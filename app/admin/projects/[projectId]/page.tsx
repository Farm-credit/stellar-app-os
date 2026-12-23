import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { AdminProjectDetailView } from '@/components/organisms/AdminProjectDetail/AdminProjectDetailView';
import { getAdminProjectById } from '@/lib/admin/projects';

export const dynamic = 'force-dynamic';

interface AdminProjectDetailPageProps {
  params: Promise<{
    projectId: string;
  }>;
}

export default async function AdminProjectDetailPage({
  params,
}: AdminProjectDetailPageProps): Promise<ReactNode> {
  const { projectId } = await params;
  const project = await getAdminProjectById(projectId);

  if (!project) {
    notFound();
    return null;
  }

  return <AdminProjectDetailView initialProject={project} />;
}
