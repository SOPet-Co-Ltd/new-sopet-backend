import { MigrationInterface, QueryRunner } from 'typeorm';
import {
  defaultPermissionsForAdminPreset,
  defaultPermissionsForVendorPreset,
} from '../../modules/iam/preset-defaults';

/** Add newly defined default grants to existing preset roles (idempotent). */
export class ExpandIamPresetPermissions1792000000001 implements MigrationInterface {
  name = 'ExpandIamPresetPermissions1792000000001';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const adminPresets: { id: string; preset_key: string }[] = await queryRunner.query(
      `SELECT id, preset_key::text AS preset_key FROM admin_roles WHERE preset_key IS NOT NULL`,
    );
    for (const row of adminPresets) {
      const permissions = defaultPermissionsForAdminPreset(row.preset_key);
      for (const permissionId of permissions) {
        await queryRunner.query(
          `INSERT INTO admin_role_permissions (admin_role_id, permission_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
          [row.id, permissionId],
        );
      }
    }

    const storePresets: { id: string; preset_key: string }[] = await queryRunner.query(
      `SELECT id, preset_key::text AS preset_key FROM store_roles WHERE preset_key IS NOT NULL`,
    );
    for (const row of storePresets) {
      const permissions = defaultPermissionsForVendorPreset(row.preset_key);
      for (const permissionId of permissions) {
        await queryRunner.query(
          `INSERT INTO store_role_permissions (store_role_id, permission_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
          [row.id, permissionId],
        );
      }
    }
  }

  public async down(): Promise<void> {
    // Additive migration; owners can trim presets in the UI if needed.
  }
}
