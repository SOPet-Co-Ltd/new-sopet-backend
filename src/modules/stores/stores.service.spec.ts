import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { StoresService } from './stores.service';
import { BankAccountVerificationStatus, StoreStatus } from '../../database/entities/store.entity';
import { AuditAction } from '../audit-logs/audit-log.constants';
import { StoreMemberRole } from '../../database/entities/store-member.entity';
import { UserRole } from '../../database/entities/user.entity';
import { mapAdminStore } from '../../graphql/models/mappers';

describe('StoresService', () => {
  let service: StoresService;
  let iamServiceMock: {
    isPlatformOwner: jest.Mock;
    isAdminPortalRole: jest.Mock;
    resolveAdminPermissions: jest.Mock;
    resolveStorePermissions: jest.Mock;
    assertAdminPermission: jest.Mock;
    assertStorePermission: jest.Mock;
  };
  let storeRepository: {
    findOne: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
    createQueryBuilder: jest.Mock;
  };
  let userRepository: {
    findOne: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
    createQueryBuilder: jest.Mock;
  };
  let storeMemberRepository: {
    findOne: jest.Mock;
    find: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
  };
  let orderRepository: {
    find: jest.Mock;
  };
  let orderItemRepository: {
    createQueryBuilder: jest.Mock;
  };
  let auditLogRepository: {
    createQueryBuilder: jest.Mock;
  };
  let storeSuspensionHoldService: {
    applyHoldForStore: jest.Mock;
    restoreHoldForStore: jest.Mock;
  };
  let auditLogsService: {
    log: jest.Mock;
  };
  let emailDeliveryService: {
    sendVendorAccountSuspended: jest.Mock;
  };

  beforeEach(() => {
    storeRepository = {
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((data) => data),
      save: jest.fn(async (data) => ({ ...data, id: 'store-1' })),
      createQueryBuilder: jest.fn(),
    };
    userRepository = {
      findOne: jest.fn(),
      create: jest.fn((data) => data),
      save: jest.fn(async (data) => ({ ...data, id: 'user-1' })),
      createQueryBuilder: jest.fn(),
    };
    storeMemberRepository = {
      findOne: jest.fn().mockResolvedValue(null),
      find: jest.fn().mockResolvedValue([]),
      create: jest.fn((data) => data),
      save: jest.fn(async (data) => data),
    };
    orderRepository = {
      find: jest.fn().mockResolvedValue([]),
    };
    orderItemRepository = {
      createQueryBuilder: jest.fn(),
    };
    auditLogRepository = {
      createQueryBuilder: jest.fn(() => ({
        orderBy: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue([]),
      })),
    };
    storeSuspensionHoldService = {
      applyHoldForStore: jest.fn().mockResolvedValue({ ordersTouched: 0, itemsHeld: 0 }),
      restoreHoldForStore: jest.fn().mockResolvedValue({ ordersTouched: 0, itemsRestored: 0 }),
    };
    auditLogsService = {
      log: jest.fn().mockResolvedValue(undefined),
    };
    emailDeliveryService = {
      sendVendorAccountSuspended: jest.fn().mockResolvedValue(undefined),
    };
    iamServiceMock = {
      isPlatformOwner: jest.fn((role: string) => role === 'admin'),
      isAdminPortalRole: jest.fn((role: string) => role === 'admin_staff' || role === 'marketing'),
      resolveAdminPermissions: jest.fn().mockResolvedValue(new Set()),
      resolveStorePermissions: jest.fn().mockResolvedValue(new Set()),
      assertAdminPermission: jest.fn(),
      assertStorePermission: jest.fn(),
    };

    service = new StoresService(
      storeRepository as never,
      userRepository as never,
      storeMemberRepository as never,
      orderRepository as never,
      orderItemRepository as never,
      auditLogRepository as never,
      {
        notifyVendorAboutStoreStatus: jest.fn().mockResolvedValue(undefined),
      } as never,
      { publish: jest.fn().mockResolvedValue(undefined) } as never,
      {
        deleteObject: jest.fn(),
      } as never,
      auditLogsService as never,
      storeSuspensionHoldService as never,
      emailDeliveryService as never,
      iamServiceMock as never,
      {
        seedPresetsForStore: jest.fn().mockResolvedValue(undefined),
      } as never,
    );
  });

  it('throws conflict when owner email already exists', async () => {
    userRepository.findOne.mockResolvedValue({ id: 'existing' });

    await expect(
      service.create({
        name: 'My Store',
        ownerEmail: 'exists@test.com',
        ownerPassword: 'password123',
        ownerFullName: 'Owner',
        description: 'A store',
      }),
    ).rejects.toThrow(ConflictException);
  });

  it('creates store and vendor user', async () => {
    userRepository.findOne.mockResolvedValue(null);

    const store = await service.create({
      name: 'My Store',
      ownerEmail: 'new@test.com',
      ownerPassword: 'password123',
      ownerFullName: 'Owner',
      description: 'A store',
    });

    expect(userRepository.save).toHaveBeenCalledWith(
      expect.objectContaining({ role: UserRole.VENDOR }),
    );
    expect(store.id).toBe('store-1');
    expect(store.status).toBe(StoreStatus.PENDING);
    expect(store.slug).toBe('my-store');
  });

  it('creates store with random slug for all-Thai names', async () => {
    userRepository.findOne.mockResolvedValue(null);
    storeRepository.findOne.mockResolvedValue(null);

    const store = await service.create({
      name: 'ร้านอาหารสัตว์',
      ownerEmail: 'new@test.com',
      ownerPassword: 'password123',
      ownerFullName: 'Owner',
      description: 'A store',
    });

    expect(store.slug).toMatch(/^[a-z0-9]{8}$/);
  });

  it('creates store with random slug when slugified name collides', async () => {
    userRepository.findOne.mockResolvedValue(null);
    storeRepository.findOne.mockImplementation(async (query: { where?: { slug?: string } }) => {
      if (query.where?.slug === 'my-store') {
        return { id: 'existing-store' };
      }
      return null;
    });

    const store = await service.create({
      name: 'My Store',
      ownerEmail: 'new@test.com',
      ownerPassword: 'password123',
      ownerFullName: 'Owner',
      description: 'A store',
    });

    expect(store.slug).toMatch(/^[a-z0-9]{8}$/);
    expect(store.slug).not.toBe('my-store');
  });

  it('approves only pending stores', async () => {
    storeRepository.findOne.mockResolvedValue({
      id: 'store-1',
      status: StoreStatus.APPROVED,
    });

    await expect(service.approve('store-1', { adminId: 'admin-1' })).rejects.toMatchObject({
      response: { code: 'INVALID_STATUS' },
    });
  });

  it('approves pending store', async () => {
    const pending = {
      id: 'store-1',
      ownerId: 'owner-1',
      status: StoreStatus.PENDING,
    };
    storeRepository.findOne.mockResolvedValue(pending);
    storeRepository.save.mockImplementation(async (s) => s);

    const result = await service.approve('store-1', { adminId: 'admin-1' });

    expect(result.status).toBe(StoreStatus.APPROVED);
    expect(result.approvedBy).toBe('admin-1');
    expect(result.approvedAt).toBeInstanceOf(Date);
  });

  it('throws when store not found', async () => {
    storeRepository.findOne.mockResolvedValue(null);

    await expect(service.findOne('missing')).rejects.toThrow(NotFoundException);
  });

  it('rejects non-pending store', async () => {
    storeRepository.findOne.mockResolvedValue({
      id: 'store-1',
      status: StoreStatus.APPROVED,
    });

    await expect(
      service.reject('store-1', { adminId: 'admin-1', rejectionReason: 'Invalid docs' }),
    ).rejects.toMatchObject({ response: { code: 'INVALID_STATUS' } });
  });

  it('rejects pending store with reason', async () => {
    const pending = { id: 'store-1', ownerId: 'owner-1', status: StoreStatus.PENDING };
    storeRepository.findOne.mockResolvedValue(pending);
    storeRepository.save.mockImplementation(async (s) => s);

    const result = await service.reject('store-1', {
      adminId: 'admin-1',
      rejectionReason: 'Invalid docs',
    });

    expect(result.status).toBe(StoreStatus.REJECTED);
    expect(result.rejectionReason).toBe('Invalid docs');
  });

  it('suspends store', async () => {
    storeRepository.findOne.mockResolvedValue({ id: 'store-1', status: StoreStatus.APPROVED });
    storeRepository.save.mockImplementation(async (s) => s);

    const result = await service.suspend('store-1', 'admin-1');

    expect(result.status).toBe(StoreStatus.SUSPENDED);
  });

  it('calls applyHoldForStore after status persist on suspend', async () => {
    const callOrder: string[] = [];
    storeRepository.findOne.mockResolvedValue({ id: 'store-1', status: StoreStatus.APPROVED });
    storeRepository.save.mockImplementation(async (s) => {
      callOrder.push('save');
      return s;
    });
    storeSuspensionHoldService.applyHoldForStore.mockImplementation(async () => {
      callOrder.push('applyHold');
      return { ordersTouched: 1, itemsHeld: 2 };
    });

    const result = await service.suspend('store-1', 'admin-1');

    expect(result.status).toBe(StoreStatus.SUSPENDED);
    expect(storeSuspensionHoldService.applyHoldForStore).toHaveBeenCalledWith('store-1');
    expect(storeSuspensionHoldService.restoreHoldForStore).not.toHaveBeenCalled();
    expect(callOrder.indexOf('save')).toBeLessThan(callOrder.indexOf('applyHold'));
  });

  it('reactivates suspended store and calls restoreHoldForStore after status persist', async () => {
    const callOrder: string[] = [];
    storeRepository.findOne.mockResolvedValue({ id: 'store-1', status: StoreStatus.SUSPENDED });
    storeRepository.save.mockImplementation(async (s) => {
      callOrder.push('save');
      return s;
    });
    storeSuspensionHoldService.restoreHoldForStore.mockImplementation(async () => {
      callOrder.push('restoreHold');
      return { ordersTouched: 1, itemsRestored: 2 };
    });

    const result = await service.reactivate('store-1', 'admin-1');

    expect(result.status).toBe(StoreStatus.APPROVED);
    expect(result.approvedBy).toBe('admin-1');
    expect(result.approvedAt).toBeInstanceOf(Date);
    expect(storeSuspensionHoldService.restoreHoldForStore).toHaveBeenCalledWith('store-1');
    expect(storeSuspensionHoldService.applyHoldForStore).not.toHaveBeenCalled();
    expect(callOrder.indexOf('save')).toBeLessThan(callOrder.indexOf('restoreHold'));
  });

  it('does not call restoreHoldForStore when reactivate rejects non-suspended store', async () => {
    storeRepository.findOne.mockResolvedValue({ id: 'store-1', status: StoreStatus.APPROVED });

    await expect(service.reactivate('store-1', 'admin-1')).rejects.toMatchObject({
      response: { code: 'INVALID_STATUS' },
    });
    expect(storeRepository.save).not.toHaveBeenCalled();
    expect(storeSuspensionHoldService.restoreHoldForStore).not.toHaveBeenCalled();
  });

  it('decodes a percent-encoded Thai slug before lookup', async () => {
    storeRepository.findOne.mockResolvedValue({
      id: 'store-1',
      slug: 'ร้านไทย',
      status: StoreStatus.APPROVED,
    });

    const store = await service.findBySlug(encodeURIComponent('ร้านไทย'));

    expect(storeRepository.findOne).toHaveBeenCalledWith({ where: { slug: 'ร้านไทย' } });
    expect(store.slug).toBe('ร้านไทย');
  });

  it('finds store by slug', async () => {
    storeRepository.findOne.mockResolvedValue({
      id: 'store-1',
      slug: 'my-store',
      status: StoreStatus.APPROVED,
    });

    const store = await service.findBySlug('my-store');
    expect(store.slug).toBe('my-store');
  });

  it('returns STORE_NOT_FOUND for suspended store on public findBySlug (AC-003)', async () => {
    storeRepository.findOne.mockResolvedValue({
      id: 'store-1',
      slug: 'my-store',
      status: StoreStatus.SUSPENDED,
    });

    await expect(service.findBySlug('my-store')).rejects.toMatchObject({
      response: { code: 'STORE_NOT_FOUND' },
    });
  });

  it('returns STORE_NOT_FOUND for pending store on public findBySlug', async () => {
    storeRepository.findOne.mockResolvedValue({
      id: 'store-1',
      slug: 'my-store',
      status: StoreStatus.PENDING,
    });

    await expect(service.findBySlug('my-store')).rejects.toMatchObject({
      response: { code: 'STORE_NOT_FOUND' },
    });
  });

  it('updates store owner and syncs loaded owner relation', async () => {
    const oldOwner = { id: 'owner-1', email: 'old@test.com', role: UserRole.VENDOR };
    const newOwner = { id: 'owner-2', email: 'new@test.com', role: UserRole.VENDOR };
    const store = {
      id: 'store-1',
      ownerId: 'owner-1',
      owner: oldOwner,
      name: 'Store',
      members: [{ id: 'member-1', storeId: 'store-1', userId: 'owner-1' }],
    };
    const updatedStore = {
      ...store,
      ownerId: 'owner-2',
      owner: newOwner,
    };

    storeRepository.findOne.mockResolvedValueOnce(store).mockResolvedValueOnce(updatedStore);
    userRepository.findOne.mockResolvedValue(newOwner);
    storeRepository.save.mockImplementation(async (saved) => saved);

    const result = await service.updateAsAdmin({
      id: 'store-1',
      ownerUserId: 'owner-2',
    });

    expect(store.ownerId).toBe('owner-2');
    expect(store.owner).toBe(newOwner);
    expect(store.members).toBeUndefined();
    expect(storeMemberRepository.save).toHaveBeenCalledWith(
      expect.objectContaining({
        storeId: 'store-1',
        userId: 'owner-2',
        role: StoreMemberRole.OWNER,
      }),
    );
    expect(result.ownerId).toBe('owner-2');
  });

  it('trims surrounding whitespace from name before saving (row 46 regression)', async () => {
    const store = { id: 'store-1', ownerId: 'owner-1', owner: { id: 'owner-1' }, name: 'Old Name' };
    storeRepository.findOne.mockResolvedValueOnce(store).mockResolvedValueOnce(store);
    storeRepository.save.mockImplementation(async (saved) => saved);

    await service.updateAsAdmin({
      id: 'store-1',
      name: '  New Name  ',
    });

    expect(store.name).toBe('New Name');
  });

  it('clears optional contact fields when null is sent', async () => {
    const store = {
      id: 'store-1',
      ownerId: 'owner-1',
      owner: { id: 'owner-1' },
      name: 'Shop',
      description: 'About',
      contactPhone: '0812345678',
      contactEmail: 'shop@example.com',
      address: 'Bangkok',
      status: StoreStatus.APPROVED,
      commissionRate: null,
    };
    storeRepository.findOne.mockResolvedValueOnce(store).mockResolvedValueOnce(store);
    storeRepository.save.mockImplementation(async (saved) => saved);

    await service.updateAsAdmin({
      id: 'store-1',
      description: null,
      contactPhone: null,
      contactEmail: null,
      address: null,
    });

    expect(store.description).toBeNull();
    expect(store.contactPhone).toBeNull();
    expect(store.contactEmail).toBeNull();
    expect(store.address).toBeNull();
  });

  it('rejects clearing store owner', async () => {
    storeRepository.findOne.mockResolvedValue({
      id: 'store-1',
      ownerId: 'owner-1',
      owner: { id: 'owner-1' },
    });

    await expect(
      service.updateAsAdmin({
        id: 'store-1',
        ownerUserId: null,
      }),
    ).rejects.toMatchObject({
      response: { code: 'OWNER_REQUIRED' },
    });
  });

  it('rejects unknown vendor when changing store owner', async () => {
    storeRepository.findOne.mockResolvedValue({
      id: 'store-1',
      ownerId: 'owner-1',
      owner: { id: 'owner-1' },
    });
    userRepository.findOne.mockResolvedValue(null);

    await expect(
      service.updateAsAdmin({
        id: 'store-1',
        ownerUserId: 'missing-vendor',
      }),
    ).rejects.toThrow(NotFoundException);
  });

  it('updateAsAdmin to suspended calls applyHoldForStore (admin UI path)', async () => {
    const callOrder: string[] = [];
    storeRepository.findOne
      .mockResolvedValueOnce({ id: 'store-1', status: StoreStatus.APPROVED })
      .mockResolvedValueOnce({ id: 'store-1', status: StoreStatus.SUSPENDED });
    storeRepository.save.mockImplementation(async (s) => {
      callOrder.push('save');
      return s;
    });
    storeSuspensionHoldService.applyHoldForStore.mockImplementation(async () => {
      callOrder.push('applyHold');
      return { ordersTouched: 1, itemsHeld: 1 };
    });

    const result = await service.updateAsAdmin({
      id: 'store-1',
      status: StoreStatus.SUSPENDED,
      adminId: 'admin-1',
    });

    expect(result.status).toBe(StoreStatus.SUSPENDED);
    expect(storeSuspensionHoldService.applyHoldForStore).toHaveBeenCalledWith('store-1');
    expect(storeSuspensionHoldService.restoreHoldForStore).not.toHaveBeenCalled();
    expect(callOrder.indexOf('save')).toBeLessThan(callOrder.indexOf('applyHold'));
  });

  it('updateAsAdmin suspended→approved calls restoreHoldForStore (admin UI path)', async () => {
    const callOrder: string[] = [];
    storeRepository.findOne
      .mockResolvedValueOnce({ id: 'store-1', status: StoreStatus.SUSPENDED })
      .mockResolvedValueOnce({
        id: 'store-1',
        status: StoreStatus.APPROVED,
        approvedBy: 'admin-1',
      });
    storeRepository.save.mockImplementation(async (s) => {
      callOrder.push('save');
      return s;
    });
    storeSuspensionHoldService.restoreHoldForStore.mockImplementation(async () => {
      callOrder.push('restoreHold');
      return { ordersTouched: 1, itemsRestored: 1 };
    });

    const result = await service.updateAsAdmin({
      id: 'store-1',
      status: StoreStatus.APPROVED,
      adminId: 'admin-1',
    });

    expect(result.status).toBe(StoreStatus.APPROVED);
    expect(storeSuspensionHoldService.restoreHoldForStore).toHaveBeenCalledWith('store-1');
    expect(storeSuspensionHoldService.applyHoldForStore).not.toHaveBeenCalled();
    expect(callOrder.indexOf('save')).toBeLessThan(callOrder.indexOf('restoreHold'));
  });

  it('updateAsAdmin without status change does not call hold hooks', async () => {
    storeRepository.findOne
      .mockResolvedValueOnce({ id: 'store-1', status: StoreStatus.APPROVED, name: 'Old' })
      .mockResolvedValueOnce({ id: 'store-1', status: StoreStatus.APPROVED, name: 'New' });
    storeRepository.save.mockImplementation(async (s) => s);

    await service.updateAsAdmin({
      id: 'store-1',
      name: 'New',
      adminId: 'admin-1',
    });

    expect(storeSuspensionHoldService.applyHoldForStore).not.toHaveBeenCalled();
    expect(storeSuspensionHoldService.restoreHoldForStore).not.toHaveBeenCalled();
  });

  describe('updateAsAdmin commissionRate', () => {
    const loadStore = (commissionRate: number | null) => {
      const store = {
        id: 'store-1',
        ownerId: 'owner-1',
        name: 'Pet Shop',
        status: StoreStatus.APPROVED,
        commissionRate,
      };
      storeRepository.findOne.mockImplementation(() => Promise.resolve(store));
      storeRepository.save.mockImplementation((saved) => Promise.resolve(saved));
      return store;
    };

    it('persists 0 as custom 0 when the column was NULL', async () => {
      const store = loadStore(null);

      const result = await service.updateAsAdmin({ id: 'store-1', commissionRate: 0 });

      expect(store.commissionRate).toBe(0);
      expect(result.commissionRate).toBe(0);
      expect(storeRepository.save).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'store-1', commissionRate: 0 }),
      );
    });

    it('persists 5 and leaves an omitted rate unchanged', async () => {
      const store = loadStore(null);

      await service.updateAsAdmin({ id: 'store-1', commissionRate: 5 });
      expect(store.commissionRate).toBe(5);

      await service.updateAsAdmin({ id: 'store-1', name: 'Renamed' });
      expect(store.commissionRate).toBe(5);
      expect(store.name).toBe('Renamed');
    });

    it('persists explicit 7 as custom 7', async () => {
      const store = loadStore(null);

      await service.updateAsAdmin({ id: 'store-1', commissionRate: 7 });

      expect(store.commissionRate).toBe(7);
    });

    it('leaves NULL when commissionRate is omitted', async () => {
      const store = loadStore(null);

      await service.updateAsAdmin({ id: 'store-1', name: 'Still Null Rate' });

      expect(store.commissionRate).toBeNull();
    });

    it('rejects 101 with INVALID_COMMISSION_RATE and does not write', async () => {
      const store = loadStore(5);

      await expect(
        service.updateAsAdmin({ id: 'store-1', commissionRate: 101 }),
      ).rejects.toMatchObject({
        response: { code: 'INVALID_COMMISSION_RATE' },
      });
      expect(store.commissionRate).toBe(5);
      expect(storeRepository.save).not.toHaveBeenCalled();
    });

    it('rejects 7.5 with INVALID_COMMISSION_RATE and does not write', async () => {
      const store = loadStore(5);

      await expect(
        service.updateAsAdmin({ id: 'store-1', commissionRate: 7.5 }),
      ).rejects.toMatchObject({
        response: { code: 'INVALID_COMMISSION_RATE' },
      });
      expect(store.commissionRate).toBe(5);
      expect(storeRepository.save).not.toHaveBeenCalled();
    });

    it('rejects a non-integer with INVALID_COMMISSION_RATE and does not write', async () => {
      const store = loadStore(5);

      await expect(
        service.updateAsAdmin({ id: 'store-1', commissionRate: '10' as unknown as number }),
      ).rejects.toMatchObject({
        response: { code: 'INVALID_COMMISSION_RATE' },
      });
      expect(store.commissionRate).toBe(5);
      expect(storeRepository.save).not.toHaveBeenCalled();
    });

    it('emits INFO with storeId, old, and new on successful persist and no PII', async () => {
      loadStore(null);
      const logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation();

      await service.updateAsAdmin({ id: 'store-1', commissionRate: 0 });

      expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('store-1'));
      expect(logSpy).toHaveBeenCalledWith(expect.stringMatching(/old=null/));
      expect(logSpy).toHaveBeenCalledWith(expect.stringMatching(/new=0/));
      const message = logSpy.mock.calls.map((call) => String(call[0])).join(' ');
      expect(message).not.toMatch(/Pet Shop|jwt|Bearer|@/i);
      logSpy.mockRestore();
    });

    it('does not emit a rate-change INFO when the rate is rejected', async () => {
      loadStore(5);
      const logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation();

      await expect(
        service.updateAsAdmin({ id: 'store-1', commissionRate: 101 }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(logSpy).not.toHaveBeenCalled();
      logSpy.mockRestore();
    });
  });

  describe('mapAdminStore commissionRate', () => {
    const baseStore = {
      id: 'store-1',
      ownerId: 'owner-1',
      name: 'Pet Shop',
      slug: 'pet-shop',
      description: null,
      logoUrl: null,
      bannerUrl: null,
      status: StoreStatus.APPROVED,
      contactPhone: null,
      contactEmail: null,
      address: null,
      bankAccountName: null,
      bankAccountNumber: null,
      bankName: null,
      payoutSchedule: 'manual',
      payoutSchedulePaused: false,
      owner: undefined,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      updatedAt: new Date('2026-01-02T00:00:00.000Z'),
    };

    it('preserves SQL NULL as null and does not substitute 7', () => {
      const mapped = mapAdminStore({ ...baseStore, commissionRate: null } as never);
      expect(mapped.commissionRate).toBeNull();
    });

    it('maps 0 as 0', () => {
      const mapped = mapAdminStore({ ...baseStore, commissionRate: 0 } as never);
      expect(mapped.commissionRate).toBe(0);
    });

    it('maps custom 7 as 7', () => {
      const mapped = mapAdminStore({ ...baseStore, commissionRate: 7 } as never);
      expect(mapped.commissionRate).toBe(7);
    });
  });

  describe('updateVendorAsAdmin', () => {
    it('sends suspension email once when vendor account becomes inactive', async () => {
      const vendor = {
        id: 'vendor-1',
        email: 'vendor@test.com',
        fullName: 'Vendor One',
        isActive: true,
        role: UserRole.VENDOR,
        ownedStores: [{ id: 'store-1', name: 'Pet Shop' }],
      };
      userRepository.findOne.mockResolvedValue(vendor);
      userRepository.save.mockImplementation(async (data) => data);

      const result = await service.updateVendorAsAdmin({ id: 'vendor-1', isActive: false });

      expect(result.isActive).toBe(false);
      expect(emailDeliveryService.sendVendorAccountSuspended).toHaveBeenCalledTimes(1);
      expect(emailDeliveryService.sendVendorAccountSuspended).toHaveBeenCalledWith(
        'vendor@test.com',
        {
          vendorName: 'Vendor One',
          storeName: 'Pet Shop',
        },
      );
    });

    it('does not send suspension email when vendor is already inactive', async () => {
      userRepository.findOne.mockResolvedValue({
        id: 'vendor-1',
        email: 'vendor@test.com',
        fullName: 'Vendor One',
        isActive: false,
        role: UserRole.VENDOR,
        ownedStores: [],
      });
      userRepository.save.mockImplementation(async (data) => data);

      await service.updateVendorAsAdmin({ id: 'vendor-1', isActive: false });

      expect(emailDeliveryService.sendVendorAccountSuspended).not.toHaveBeenCalled();
    });

    it('does not send suspension email when reactivating a vendor', async () => {
      userRepository.findOne.mockResolvedValue({
        id: 'vendor-1',
        email: 'vendor@test.com',
        fullName: 'Vendor One',
        isActive: false,
        role: UserRole.VENDOR,
        ownedStores: [],
      });
      userRepository.save.mockImplementation(async (data) => data);

      await service.updateVendorAsAdmin({ id: 'vendor-1', isActive: true });

      expect(emailDeliveryService.sendVendorAccountSuspended).not.toHaveBeenCalled();
    });

    it('does not send suspension email when updating profile without status change', async () => {
      userRepository.findOne
        .mockResolvedValueOnce({
          id: 'vendor-1',
          email: 'vendor@test.com',
          fullName: 'Old Name',
          isActive: true,
          role: UserRole.VENDOR,
          ownedStores: [],
        })
        .mockResolvedValueOnce(null);
      userRepository.save.mockImplementation(async (data) => data);

      await service.updateVendorAsAdmin({ id: 'vendor-1', fullName: 'New Name' });

      expect(emailDeliveryService.sendVendorAccountSuspended).not.toHaveBeenCalled();
    });

    it('clears emailVerified when vendor email changes', async () => {
      userRepository.findOne
        .mockResolvedValueOnce({
          id: 'vendor-1',
          email: 'old@test.com',
          fullName: 'Vendor One',
          isActive: true,
          emailVerified: true,
          role: UserRole.VENDOR,
          ownedStores: [],
        })
        .mockResolvedValueOnce(null);
      userRepository.save.mockImplementation(async (data) => data);

      const result = await service.updateVendorAsAdmin({
        id: 'vendor-1',
        email: 'new@test.com',
      });

      expect(result.email).toBe('new@test.com');
      expect(result.emailVerified).toBe(false);
    });

    it('keeps emailVerified when email is unchanged', async () => {
      userRepository.findOne
        .mockResolvedValueOnce({
          id: 'vendor-1',
          email: 'vendor@test.com',
          fullName: 'Vendor One',
          isActive: true,
          emailVerified: true,
          role: UserRole.VENDOR,
          ownedStores: [],
        })
        .mockResolvedValueOnce({ id: 'vendor-1', email: 'vendor@test.com' });
      userRepository.save.mockImplementation(async (data) => data);

      const result = await service.updateVendorAsAdmin({
        id: 'vendor-1',
        email: 'vendor@test.com',
        fullName: 'Renamed',
      });

      expect(result.emailVerified).toBe(true);
    });
  });

  describe('getVendorInsightsForAdmin', () => {
    it('returns revenue stats, memberships, and synthesized activities', async () => {
      const vendor = {
        id: 'vendor-1',
        role: UserRole.VENDOR,
        hasVendorAccess: true,
        createdAt: new Date('2025-01-01T00:00:00Z'),
        lastLoginAt: new Date('2026-01-10T08:00:00Z'),
        ownedStores: [
          {
            id: 'store-1',
            name: 'Pet Shop',
            slug: 'pet-shop',
            status: StoreStatus.APPROVED,
            createdAt: new Date('2025-02-01T00:00:00Z'),
          },
        ],
      };
      userRepository.findOne.mockResolvedValue(vendor);

      const statsQb = {
        select: jest.fn().mockReturnThis(),
        addSelect: jest.fn().mockReturnThis(),
        innerJoin: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        groupBy: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        limit: jest.fn().mockReturnThis(),
        getRawOne: jest.fn().mockResolvedValue({
          orderCount: '3',
          totalRevenue: '4500',
          lastOrderAt: new Date('2026-01-08T12:00:00Z'),
        }),
        getRawMany: jest.fn().mockResolvedValue([{ id: 'order-1' }]),
      };
      orderItemRepository.createQueryBuilder.mockReturnValue(statsQb);

      orderRepository.find.mockResolvedValue([
        {
          id: 'order-1',
          orderNumber: 'ORD-001',
          status: 'paid',
          total: 1500,
          createdAt: new Date('2026-01-08T12:00:00Z'),
          items: [
            {
              productName: 'Dog Food',
              quantity: 1,
              unitPrice: 1500,
              subtotal: 1500,
            },
          ],
        },
      ]);

      storeMemberRepository.find.mockResolvedValue([
        {
          storeId: 'store-2',
          role: StoreMemberRole.STAFF,
          createdAt: new Date('2025-06-01T00:00:00Z'),
          store: {
            id: 'store-2',
            name: 'Partner Store',
            slug: 'partner-store',
            status: StoreStatus.APPROVED,
            ownerId: 'other-vendor',
          },
        },
      ]);

      const result = await service.getVendorInsightsForAdmin('vendor-1');

      expect(result.storeCount).toBe(1);
      expect(result.membershipCount).toBe(1);
      expect(result.totalRevenue).toBe(4500);
      expect(result.orderCount).toBe(3);
      expect(result.averageOrderValue).toBe(1500);
      expect(result.memberships[0].storeName).toBe('Partner Store');
      expect(result.recentOrders).toHaveLength(1);
      expect(result.activities.some((activity) => activity.kind === 'store_created')).toBe(true);
      expect(result.activities.some((activity) => activity.kind === 'membership_joined')).toBe(
        true,
      );
    });

    it('throws NotFound when vendor does not exist', async () => {
      userRepository.findOne.mockResolvedValue(null);

      await expect(service.getVendorInsightsForAdmin('missing')).rejects.toThrow(NotFoundException);
    });
  });

  describe('bank account verification', () => {
    const previousBankKey = process.env.BANK_DATA_ENCRYPTION_KEY;

    beforeAll(() => {
      process.env.BANK_DATA_ENCRYPTION_KEY = 'test-bank-encryption-key';
    });

    afterAll(() => {
      process.env.BANK_DATA_ENCRYPTION_KEY = previousBankKey;
    });

    const verifiedStore = () => ({
      id: 'store-1',
      name: 'Store',
      bankAccountName: 'Old Name',
      bankAccountNumber: '1111111111',
      bankName: 'ธนาคารกสิกรไทย',
      bankCode: 'kbank',
      bankAccountVerificationStatus: BankAccountVerificationStatus.VERIFIED,
      bankAccountRejectionReason: null,
    });

    it('saves bank details without changing verification status', async () => {
      storeRepository.findOne.mockResolvedValue({
        ...verifiedStore(),
        bankAccountVerificationStatus: BankAccountVerificationStatus.REJECTED,
        bankAccountRejectionReason: 'Name mismatch',
      });

      const saved = await service.updateStorePayout('store-1', {
        bankAccountName: 'New Name',
        bankAccountNumber: '2222222222',
        bankName: 'ธนาคารกรุงศรีอยุธยา',
        bankCode: 'bay',
      });

      expect(saved.bankAccountName).toBe('New Name');
      expect(saved.bankAccountVerificationStatus).toBe(BankAccountVerificationStatus.REJECTED);
      expect(saved.bankAccountRejectionReason).toBe('Name mismatch');
      expect(storeRepository.save).toHaveBeenCalledWith(
        expect.objectContaining({
          bankAccountName: 'New Name',
          bankAccountNumber: expect.stringMatching(/^enc:v1:/),
          bankAccountVerificationStatus: BankAccountVerificationStatus.REJECTED,
        }),
      );
    });

    it('persists plaintext bank number when encryption key is missing', async () => {
      const key = process.env.BANK_DATA_ENCRYPTION_KEY;
      delete process.env.BANK_DATA_ENCRYPTION_KEY;
      try {
        storeRepository.findOne.mockResolvedValue(verifiedStore());

        await service.updateStorePayout('store-1', {
          bankAccountName: 'New Name',
          bankAccountNumber: '2222222222',
          bankName: 'ธนาคารกรุงศรีอยุธยา',
          bankCode: 'bay',
        });

        expect(storeRepository.save).toHaveBeenCalledWith(
          expect.objectContaining({
            bankAccountNumber: '2222222222',
          }),
        );
      } finally {
        process.env.BANK_DATA_ENCRYPTION_KEY = key;
      }
    });

    it('verifyStoreBankAccount marks verified, clears reason and writes audit log', async () => {
      userRepository.findOne.mockResolvedValue({ id: 'admin-1', email: 'admin@sopet.org' });
      storeRepository.findOne.mockResolvedValue({
        ...verifiedStore(),
        bankAccountVerificationStatus: BankAccountVerificationStatus.PENDING_REVIEW,
        bankAccountRejectionReason: 'old',
      });

      const saved = await service.verifyStoreBankAccount('store-1', 'admin-1');

      expect(saved.bankAccountVerificationStatus).toBe(BankAccountVerificationStatus.VERIFIED);
      expect(saved.bankAccountRejectionReason).toBeNull();
      expect(auditLogsService.log).toHaveBeenCalledWith(
        expect.objectContaining({
          action: AuditAction.STORE_BANK_VERIFIED,
          resourceId: 'store-1',
        }),
      );
    });

    it('rejectStoreBankAccount marks rejected with reason and writes audit log', async () => {
      userRepository.findOne.mockResolvedValue({ id: 'admin-1', email: 'admin@sopet.org' });
      storeRepository.findOne.mockResolvedValue({
        ...verifiedStore(),
        bankAccountVerificationStatus: BankAccountVerificationStatus.PENDING_REVIEW,
      });

      const saved = await service.rejectStoreBankAccount('store-1', ' Name mismatch ', 'admin-1');

      expect(saved.bankAccountVerificationStatus).toBe(BankAccountVerificationStatus.REJECTED);
      expect(saved.bankAccountRejectionReason).toBe('Name mismatch');
      expect(auditLogsService.log).toHaveBeenCalledWith(
        expect.objectContaining({
          action: AuditAction.STORE_BANK_REJECTED,
          metadata: expect.objectContaining({ reason: 'Name mismatch' }),
        }),
      );
    });

    it('rejectStoreBankAccount requires a reason', async () => {
      storeRepository.findOne.mockResolvedValue(verifiedStore());

      await expect(service.rejectStoreBankAccount('store-1', '  ', 'admin-1')).rejects.toThrow(
        BadRequestException,
      );
      expect(storeRepository.save).not.toHaveBeenCalled();
    });
  });

  it('paginates admin stores without loading products', async () => {
    const qb = {
      leftJoinAndSelect: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      addOrderBy: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      getManyAndCount: jest.fn().mockResolvedValue([[{ id: 'store-1' }], 1]),
    };
    storeRepository.createQueryBuilder.mockReturnValue(qb);

    const result = await service.findAllForAdmin({ page: 2, limit: 500, sort: 'name:asc' });

    expect(qb.leftJoinAndSelect).toHaveBeenCalledTimes(1);
    expect(qb.leftJoinAndSelect).toHaveBeenCalledWith('store.owner', 'owner');
    expect(qb.skip).toHaveBeenCalledWith(100);
    expect(qb.take).toHaveBeenCalledWith(100);
    expect(result.pagination).toEqual({ page: 2, limit: 100, total: 1, totalPages: 1 });
  });

  it('rejects an unknown admin store status filter', async () => {
    await expect(service.findAllForAdmin({ status: 'archived' })).rejects.toMatchObject({
      response: { code: 'INVALID_STORE_STATUS' },
    });
    expect(storeRepository.createQueryBuilder).not.toHaveBeenCalled();
  });

  it('paginates admin vendors with a store count and no nested stores', async () => {
    const countQb = {
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getCount: jest.fn().mockResolvedValue(3),
    };
    const listQb = {
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      addSelect: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      addOrderBy: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      getRawAndEntities: jest.fn().mockResolvedValue({
        entities: [{ id: 'vendor-1' }],
        raw: [{ store_count: 4 }],
      }),
    };
    userRepository.createQueryBuilder.mockReturnValueOnce(countQb).mockReturnValueOnce(listQb);

    const result = await service.findVendors({ status: 'active', sort: 'storeCount:desc' });

    expect(countQb.where).toHaveBeenCalled();
    expect(listQb.addSelect).toHaveBeenCalled();
    expect(listQb.orderBy).toHaveBeenCalledWith('store_count', 'DESC');
    expect(result.items).toEqual([{ user: { id: 'vendor-1' }, storeCount: 4 }]);
    expect(result.pagination).toEqual({ page: 1, limit: 20, total: 3, totalPages: 1 });
  });

  describe('assertStoreAccess', () => {
    it('rejects empty or non-uuid store ids before querying', async () => {
      await expect(service.assertStoreAccess('user-1', '')).rejects.toMatchObject({
        response: { code: 'INVALID_STORE_ID' },
      });
      await expect(service.assertStoreAccess('user-1', 'not-a-uuid')).rejects.toMatchObject({
        response: { code: 'INVALID_STORE_ID' },
      });
      expect(storeRepository.findOne).not.toHaveBeenCalled();
    });
  });

  describe('assertActorStoreAccess', () => {
    const storeId = '11111111-1111-1111-1111-111111111111';

    beforeEach(() => {
      storeRepository.findOne.mockImplementation(async (query: { where?: { id?: string } }) => {
        if (query.where?.id === storeId) {
          return { id: storeId, status: StoreStatus.APPROVED };
        }
        return null;
      });
    });

    it('allows platform admin when the store exists', async () => {
      const result = await service.assertActorStoreAccess('admin', 'admin-1', storeId);
      expect(result).toBe(storeId);
      expect(storeRepository.findOne).toHaveBeenCalled();
    });

    it('requires membership for vendors', async () => {
      jest.spyOn(service, 'userHasStoreAccess').mockResolvedValue(false);

      await expect(service.assertActorStoreAccess('vendor', 'user-1', storeId)).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('blocks vendors on suspended stores when requireActive is set', async () => {
      jest.spyOn(service, 'userHasStoreAccess').mockResolvedValue(true);
      jest.spyOn(service, 'isStoreSuspended').mockResolvedValue(true);

      await expect(
        service.assertActorStoreAccess('vendor', 'user-1', storeId, {
          requireActive: true,
          action: 'update products',
        }),
      ).rejects.toMatchObject({ response: { code: 'STORE_SUSPENDED' } });
    });

    it('allows admin on suspended stores regardless of requireActive', async () => {
      jest.spyOn(service, 'isStoreSuspended').mockResolvedValue(true);

      await expect(
        service.assertActorStoreAccess('admin', 'admin-1', storeId, {
          requireActive: true,
          action: 'update products',
        }),
      ).resolves.toBe(storeId);
    });
  });

  describe('developer store member permissions', () => {
    const storeId = '11111111-1111-1111-1111-111111111111';
    const developerId = '22222222-2222-2222-2222-222222222222';

    beforeEach(() => {
      storeRepository.findOne.mockResolvedValue({ id: storeId, ownerId: 'owner-1' });
    });

    it('allows developer API access via membership', async () => {
      storeMemberRepository.findOne.mockResolvedValue({
        storeId,
        userId: developerId,
        role: StoreMemberRole.DEVELOPER,
      });
      iamServiceMock.resolveStorePermissions.mockResolvedValue(new Set(['vendor.api_keys.manage']));

      await expect(service.assertStoreApiAccess(developerId, storeId)).resolves.toBeUndefined();
    });

    it('rejects developer product/order writes', async () => {
      jest.spyOn(service, 'userHasStoreAccess').mockResolvedValue(true);
      storeMemberRepository.findOne.mockResolvedValue({
        storeId,
        userId: developerId,
        role: StoreMemberRole.DEVELOPER,
      });
      iamServiceMock.resolveStorePermissions.mockResolvedValue(
        new Set(['vendor.orders.read', 'vendor.products.read']),
      );

      await expect(
        service.assertStoreSalesWriteIfVendor('vendor', developerId, storeId),
      ).rejects.toMatchObject({ response: { code: 'DEVELOPER_READ_ONLY' } });
    });
  });
});
