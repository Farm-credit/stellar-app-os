'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/atoms/Button';
import { Text } from '@/components/atoms/Text';
import { AdminProjectTable } from '@/components/organisms/AdminProjectTable/AdminProjectTable';
import type { BulkActionPayload } from '@/lib/types/admin';
import type { AdminProjectDetail } from '@/lib/types/adminProject';

export default function AdminProjectsPage(): ReactNode {
  const router = useRouter();
  const [projects, setProjects] = useState<AdminProjectDetail[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const loadProjects = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const response = await fetch('/api/admin/projects', { cache: 'no-store' });
      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as { error?: string };
        throw new Error(payload.error ?? `Failed to load projects (${response.status})`);
      }
      const data = (await response.json()) as { projects: AdminProjectDetail[] };
      setProjects(data.projects ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load projects.');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadProjects();
  }, [loadProjects]);

  const handleProjectUpdate = useCallback(
    async (payload: BulkActionPayload) => {
      setError(null);
      const results = await Promise.all(
        payload.projectIds.map(async (projectId) => {
          const response = await fetch(`/api/admin/projects/${encodeURIComponent(projectId)}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: payload.action,
              reason: payload.reason,
            }),
          });
          if (!response.ok) {
            const errBody = (await response.json().catch(() => ({}))) as { error?: string };
            throw new Error(errBody.error ?? `Failed to update project ${projectId}`);
          }
          return (await response.json()) as { project: AdminProjectDetail };
        })
      );

      if (payload.action === 'delete') {
        const deletedIds = new Set(payload.projectIds);
        setProjects((current) => current.filter((item) => !deletedIds.has(item.id)));
      } else {
        const updatedMap = new Map(results.map((r) => [r.project.id, r.project]));
        setProjects((current) => current.map((item) => updatedMap.get(item.id) ?? item));
      }
    },
    []
  );

  const handleNavigateDetail = useCallback(
    (projectId: string) => {
      router.push(`/admin/projects/${encodeURIComponent(projectId)}`);
    },
    [router]
  );

  return (
    <div className="container mx-auto max-w-7xl px-4 py-8 sm:py-10">
      <div className="mb-8 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <Text as="h1" variant="h2" className="mb-2">
            Admin Projects
          </Text>
          <Text as="p" variant="muted">
            Manage live project records, milestones, verification status, reward pools, and
            lifecycle approvals.
          </Text>
        </div>
        <Button variant="outline" onClick={() => void loadProjects()} disabled={isLoading}>
          {isLoading ? 'Refreshing...' : 'Refresh'}
        </Button>
      </div>

      {error ? (
        <div
          role="alert"
          className="mb-6 rounded-md border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive"
        >
          {error}
        </div>
      ) : null}

      {isLoading && projects.length === 0 ? (
        <div className="rounded-lg border border-border p-8 text-center text-sm text-muted-foreground">
          Loading live project records...
        </div>
      ) : (
        <AdminProjectTable
          projects={projects}
          onProjectUpdate={handleProjectUpdate}
          onNavigateDetail={handleNavigateDetail}
        />
      )}
    </div>
  );
}
