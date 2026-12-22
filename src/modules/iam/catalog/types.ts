export type IamDomain = 'admin' | 'vendor';

export interface PermissionDefinition {
  id: string;
  labelTh: string;
  descriptionTh?: string;
}

export interface PermissionSection {
  id: string;
  labelTh: string;
  permissions: PermissionDefinition[];
}

export interface PermissionCatalog {
  domain: IamDomain;
  sections: PermissionSection[];
}

export function allPermissionIds(catalog: PermissionCatalog): string[] {
  return catalog.sections.flatMap((s) => s.permissions.map((p) => p.id));
}
