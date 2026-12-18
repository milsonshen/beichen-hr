export type DataScope = 'all' | 'org' | 'self';

export const ALL_PERMISSIONS = [
  'dashboard:read',
  'org:read', 'org:write',
  'position:read', 'position:write',
  'employee:read', 'employee:write', 'employee:sensitive',
  'recruiting:read', 'recruiting:write', 'offer:write',
  'onboarding:read', 'onboarding:write',
  'workflow:read', 'workflow:write',
  'custom_field:read', 'custom_field:write',
  'user:read', 'user:write', 'role:read', 'role:write',
  'audit:read',
  'ai:use',
  'attendance:read', 'attendance:manage', 'attendance:approve',
  'payroll:view', 'payroll:manage',
  'performance:read', 'performance:manage',
  'training:read', 'training:manage',
  'message:read', 'message:write',
] as const;

export type Permission = (typeof ALL_PERMISSIONS)[number];

export interface RoleSeed {
  code: string;
  name: string;
  description: string;
  data_scope: DataScope;
  permissions: string[];
}

export const ROLE_SEEDS: RoleSeed[] = [
  {
    code: 'super_admin', name: '系统管理员', description: '租户内最高权限，可管理账号、角色与全部业务数据', data_scope: 'all', permissions: ['*'],
  },
  {
    code: 'hr_admin', name: '人力资源负责人', description: '人事、招聘、入职、审批流与自定义字段的全量管理权限', data_scope: 'all',
    permissions: [
      'dashboard:read', 'org:read', 'org:write', 'position:read', 'position:write',
      'employee:read', 'employee:write', 'employee:sensitive',
      'recruiting:read', 'recruiting:write', 'offer:write', 'onboarding:read', 'onboarding:write',
      'workflow:read', 'workflow:write', 'custom_field:read', 'custom_field:write',
      'user:read', 'role:read', 'audit:read', 'ai:use',
      'attendance:read', 'attendance:manage', 'attendance:approve',
      'payroll:view', 'payroll:manage', 'performance:read', 'performance:manage',
      'training:read', 'training:manage',
      'message:read', 'message:write',
    ],
  },
  {
    code: 'recruiter', name: '招聘专员', description: '负责招聘需求、候选人、面试、Offer 与入职跟进', data_scope: 'all',
    permissions: [
      'dashboard:read', 'org:read', 'position:read', 'employee:read',
      'recruiting:read', 'recruiting:write', 'offer:write', 'onboarding:read', 'onboarding:write',
      'custom_field:read', 'workflow:read', 'ai:use',
      'attendance:read', 'payroll:view', 'performance:read', 'training:read',
      'message:read', 'message:write',
    ],
  },
  {
    code: 'manager', name: '部门负责人', description: '查看本部门及下级组织员工，参与审批与面试评估', data_scope: 'org',
    permissions: [
      'dashboard:read', 'org:read', 'position:read', 'employee:read', 'recruiting:read', 'onboarding:read', 'workflow:read', 'ai:use',
      'attendance:read', 'attendance:approve', 'payroll:view', 'performance:read', 'training:read',
    ],
  },
  {
    code: 'employee', name: '员工', description: '仅可查看本人档案与组织信息', data_scope: 'self',
    permissions: [
      'dashboard:read', 'org:read', 'position:read', 'employee:read', 'ai:use',
      'attendance:read', 'payroll:view', 'performance:read', 'training:read',
    ],
  },
];

export const DATA_SCOPE_RANK: Record<DataScope, number> = { self: 1, org: 2, all: 3 };

export function hasPermission(permissions: Set<string>, perm: string): boolean {
  return permissions.has('*') || permissions.has(perm);
}
