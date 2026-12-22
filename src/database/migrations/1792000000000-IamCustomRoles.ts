import { MigrationInterface, QueryRunner } from 'typeorm';
import {
  ADMIN_PRESET_NAMES,
  ADMIN_PRESET_KEYS,
  VENDOR_PRESET_NAMES,
  VENDOR_PRESET_KEYS,
  defaultPermissionsForAdminPreset,
  defaultPermissionsForVendorPreset,
} from '../../modules/iam/preset-defaults';
import { StoreMemberRole } from '../entities/store-member.entity';

async function insertAdminPreset(
  queryRunner: QueryRunner,
  presetKey: string,
  name: string,
): Promise<string> {
  const rows = await queryRunner.query(
    `INSERT INTO admin_roles (name, is_preset, preset_key) VALUES ($1, true, $2) RETURNING id`,
    [name, presetKey],
  );
  const roleId = rows[0].id as string;
  const permissions = defaultPermissionsForAdminPreset(presetKey);
  for (const permissionId of permissions) {
    await queryRunner.query(
      `INSERT INTO admin_role_permissions (admin_role_id, permission_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
      [roleId, permissionId],
    );
  }
  return roleId;
}

async function insertStorePresets(
  queryRunner: QueryRunner,
  storeId: string,
): Promise<{
  managerId: string;
  staffId: string;
  developerId: string;
}> {
  const keys = [
    { key: VENDOR_PRESET_KEYS.manager, name: VENDOR_PRESET_NAMES.manager },
    { key: VENDOR_PRESET_KEYS.staff, name: VENDOR_PRESET_NAMES.staff },
    { key: VENDOR_PRESET_KEYS.developer, name: VENDOR_PRESET_NAMES.developer },
  ];
  const ids: Record<string, string> = {};
  for (const { key, name } of keys) {
    const rows = await queryRunner.query(
      `INSERT INTO store_roles (store_id, name, is_preset, preset_key) VALUES ($1, $2, true, $3) RETURNING id`,
      [storeId, name, key],
    );
    const roleId = rows[0].id as string;
    ids[key] = roleId;
    for (const permissionId of defaultPermissionsForVendorPreset(key)) {
      await queryRunner.query(
        `INSERT INTO store_role_permissions (store_role_id, permission_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
        [roleId, permissionId],
      );
    }
  }
  return {
    managerId: ids[VENDOR_PRESET_KEYS.manager],
    staffId: ids[VENDOR_PRESET_KEYS.staff],
    developerId: ids[VENDOR_PRESET_KEYS.developer],
  };
}

function mapMemberRoleToPreset(memberRole: string): string {
  switch (memberRole) {
    case StoreMemberRole.MANAGER:
      return VENDOR_PRESET_KEYS.manager;
    case StoreMemberRole.DEVELOPER:
      return VENDOR_PRESET_KEYS.developer;
    case StoreMemberRole.STAFF:
    default:
      return VENDOR_PRESET_KEYS.staff;
  }
}

export class IamCustomRoles1792000000000 implements MigrationInterface {
  name = 'IamCustomRoles1792000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TYPE "user_role_enum" ADD VALUE IF NOT EXISTS 'admin_staff'`);
    // Postgres requires enum additions to commit before values appear in DML (55P04).
    await queryRunner.commitTransaction();
    await queryRunner.startTransaction();

    await queryRunner.query(`
      CREATE TABLE "admin_roles" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "name" character varying(120) NOT NULL,
        "is_preset" boolean NOT NULL DEFAULT false,
        "preset_key" character varying(64),
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_admin_roles" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "IDX_admin_roles_preset_key" ON "admin_roles" ("preset_key") WHERE preset_key IS NOT NULL
    `);

    await queryRunner.query(`
      CREATE TABLE "admin_role_permissions" (
        "admin_role_id" uuid NOT NULL,
        "permission_id" character varying(120) NOT NULL,
        CONSTRAINT "PK_admin_role_permissions" PRIMARY KEY ("admin_role_id", "permission_id"),
        CONSTRAINT "FK_admin_role_permissions_role" FOREIGN KEY ("admin_role_id") REFERENCES "admin_roles"("id") ON DELETE CASCADE
      )
    `);

    await queryRunner.query(`
      CREATE TABLE "store_roles" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "store_id" uuid NOT NULL,
        "name" character varying(120) NOT NULL,
        "is_preset" boolean NOT NULL DEFAULT false,
        "preset_key" character varying(64),
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_store_roles" PRIMARY KEY ("id"),
        CONSTRAINT "FK_store_roles_store" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "IDX_store_roles_store_preset" ON "store_roles" ("store_id", "preset_key") WHERE preset_key IS NOT NULL
    `);

    await queryRunner.query(`
      CREATE TABLE "store_role_permissions" (
        "store_role_id" uuid NOT NULL,
        "permission_id" character varying(120) NOT NULL,
        CONSTRAINT "PK_store_role_permissions" PRIMARY KEY ("store_role_id", "permission_id"),
        CONSTRAINT "FK_store_role_permissions_role" FOREIGN KEY ("store_role_id") REFERENCES "store_roles"("id") ON DELETE CASCADE
      )
    `);

    await queryRunner.query(`ALTER TABLE "users" ADD COLUMN "admin_role_id" uuid`);
    await queryRunner.query(`
      ALTER TABLE "users" ADD CONSTRAINT "FK_users_admin_role" FOREIGN KEY ("admin_role_id") REFERENCES "admin_roles"("id") ON DELETE SET NULL
    `);

    await queryRunner.query(`ALTER TABLE "admin_invitations" ADD COLUMN "admin_role_id" uuid`);
    await queryRunner.query(`
      ALTER TABLE "admin_invitations" ADD CONSTRAINT "FK_admin_invitations_admin_role" FOREIGN KEY ("admin_role_id") REFERENCES "admin_roles"("id") ON DELETE SET NULL
    `);

    await queryRunner.query(`ALTER TABLE "store_members" ADD COLUMN "store_role_id" uuid`);
    await queryRunner.query(`
      ALTER TABLE "store_members" ADD CONSTRAINT "FK_store_members_store_role" FOREIGN KEY ("store_role_id") REFERENCES "store_roles"("id") ON DELETE SET NULL
    `);

    await queryRunner.query(
      `ALTER TABLE "store_member_invitations" ADD COLUMN "store_role_id" uuid`,
    );
    await queryRunner.query(`
      ALTER TABLE "store_member_invitations" ADD CONSTRAINT "FK_store_invitations_store_role" FOREIGN KEY ("store_role_id") REFERENCES "store_roles"("id") ON DELETE SET NULL
    `);

    const marketingRoleId = await insertAdminPreset(
      queryRunner,
      ADMIN_PRESET_KEYS.marketing,
      ADMIN_PRESET_NAMES.marketing,
    );
    await insertAdminPreset(queryRunner, ADMIN_PRESET_KEYS.manager, ADMIN_PRESET_NAMES.manager);
    await insertAdminPreset(queryRunner, ADMIN_PRESET_KEYS.staff, ADMIN_PRESET_NAMES.staff);

    await queryRunner.query(
      `UPDATE users SET role = 'admin_staff'::user_role_enum, admin_role_id = $1 WHERE role::text = 'marketing'`,
      [marketingRoleId],
    );

    const stores: { id: string }[] = await queryRunner.query(`SELECT id FROM stores`);
    for (const store of stores) {
      const presetIds = await insertStorePresets(queryRunner, store.id);
      const members: { id: string; role: string }[] = await queryRunner.query(
        `SELECT id, role::text AS role FROM store_members WHERE store_id = $1 AND role::text != 'owner'`,
        [store.id],
      );
      for (const member of members) {
        const presetKey = mapMemberRoleToPreset(member.role);
        const storeRoleId =
          presetKey === VENDOR_PRESET_KEYS.manager
            ? presetIds.managerId
            : presetKey === VENDOR_PRESET_KEYS.developer
              ? presetIds.developerId
              : presetIds.staffId;
        await queryRunner.query(`UPDATE store_members SET store_role_id = $1 WHERE id = $2`, [
          storeRoleId,
          member.id,
        ]);
      }
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "store_member_invitations" DROP CONSTRAINT IF EXISTS "FK_store_invitations_store_role"`,
    );
    await queryRunner.query(
      `ALTER TABLE "store_member_invitations" DROP COLUMN IF EXISTS "store_role_id"`,
    );
    await queryRunner.query(
      `ALTER TABLE "store_members" DROP CONSTRAINT IF EXISTS "FK_store_members_store_role"`,
    );
    await queryRunner.query(`ALTER TABLE "store_members" DROP COLUMN IF EXISTS "store_role_id"`);
    await queryRunner.query(
      `ALTER TABLE "admin_invitations" DROP CONSTRAINT IF EXISTS "FK_admin_invitations_admin_role"`,
    );
    await queryRunner.query(
      `ALTER TABLE "admin_invitations" DROP COLUMN IF EXISTS "admin_role_id"`,
    );
    await queryRunner.query(`ALTER TABLE "users" DROP CONSTRAINT IF EXISTS "FK_users_admin_role"`);
    await queryRunner.query(`ALTER TABLE "users" DROP COLUMN IF EXISTS "admin_role_id"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "store_role_permissions"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "store_roles"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "admin_role_permissions"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "admin_roles"`);
  }
}
