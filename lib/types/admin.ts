import type {
  AdminProjectDetail,
  AdminProjectLifecycleStatus,
  AdminProjectType,
  AdminRiskRating,
} from '@/lib/types/adminProject';

export type { AdminProjectDetail, AdminProjectLifecycleStatus, AdminProjectType, AdminRiskRating };

export interface TableRow {
  id: string;
  selected: boolean;
}

export interface BulkActionPayload {
  projectIds: string[];
  action: 'approve' | 'pause' | 'archive' | 'delete';
  reason?: string;
}

export interface ConfirmationModalState {
  isOpen: boolean;
  action: 'approve' | 'pause' | 'archive' | 'delete' | null;
  projectId: string | null;
  projectIds: string[];
  reason?: string;
}

export interface TableFilterState {
  search: string;
  lifecycleStatus: AdminProjectLifecycleStatus | 'all';
  projectType: AdminProjectType | 'all';
  riskRating: 'Low' | 'Medium' | 'High' | 'all';
  sortBy: 'name' | 'lifecycleStatus' | 'credits' | 'createdAt';
  sortOrder: 'asc' | 'desc';
}

export type AdminUserRole = 'admin' | 'verifier' | 'project_owner' | 'user';

export type AdminUserStatus = 'active' | 'suspended';

export interface AdminUser {
  id: string;
  email: string;
  name: string;
  role: AdminUserRole;
  status: AdminUserStatus;
  suspended: boolean;
  suspendedAt: string | null;
  suspensionReason: string | null;
  walletAddress: string | null;
  createdAt: string;
  updatedAt: string;
  lastLoginAt: string | null;
}

export interface AdminUserListResponse {
  users: AdminUser[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface AdminUserListQuery {
  page?: number;
  pageSize?: number;
  search?: string;
  role?: AdminUserRole | 'all';
  status?: AdminUserStatus | 'all';
  sortBy?: 'name' | 'email' | 'role' | 'createdAt' | 'lastLoginAt';
  sortOrder?: 'asc' | 'desc';
}

export interface UpdateAdminUserRolePayload {
  role: AdminUserRole;
}

export interface SuspendAdminUserPayload {
  reason?: string;
}

export interface UnsuspendAdminUserPayload {
  reason?: string;
}

export interface AdminDashboardMetrics {
  totalUsers: number;
  activeUsers: number;
  suspendedUsers: number;
  totalProjects: number;
  activeProjects: number;
  pendingProjects: number;
  totalCreditsIssued: number;
  totalCreditsRetired: number;
  totalRevenue: number;
  newUsersLast30Days: number;
  newProjectsLast30Days: number;
}

export interface AdminDashboardResponse {
  metrics: AdminDashboardMetrics;
  recentUsers: AdminUser[];
  generatedAt: string;
}
</｜｜DSML｜｜ parameter>
</｜｜DSML｜｜ invoke>
</｜｜DSML｜｜ calls>