import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api, withQuery } from './api'
import type {
  ProjectInstructions,
  ScanResult,
  UserInstructions,
  SsotSkillSummary,
  SsotSkillDetail,
  PromotePreview,
  SyncPlan,
  ProjectDetail,
  DiscoveredProject,
  GitStatus,
  Manifest,
} from '@pigeonmd/core'

/**
 * A first-class project in the merged list — declared locally against the API
 * contract so the UI works whether or not `@pigeonmd/core` mirrors the shape.
 * Manually registered entries are `auto: false` and carry `addedAt`;
 * auto-detected skill-bearing projects are `auto: true` with `addedAt`
 * null/absent. The list arrives pre-sorted by lastActivity desc.
 */
export interface ProjectEntry {
  name: string
  path: string
  auto: boolean
  skillCount: number
  markers: string[]
  lastActivity: string | null
  addedAt?: string | null
}

export interface DiscoveredProjectEntry extends DiscoveredProject {
  lastActivity: string | null
}

export interface ProjectsResponse {
  projects: ProjectEntry[]
  discovered: DiscoveredProjectEntry[]
}

/** Project detail, optionally annotated with the same lastActivity field. */
export type ProjectDetailEntry = ProjectDetail & { lastActivity?: string | null }

export interface SettingsResponse {
  manifest: Manifest
  discoveredTargets: { key: string; path: string }[]
}

// ------------------------------------------------------------- provenance

/** Where a skill came from — hand-written here, or imported from github. */
export type SkillSource = 'github' | 'internal'

/**
 * Provenance fields the server annotates every skill summary with
 * (`author`, `source`, `link` — null when unset). Declared additively on top
 * of the core type so the UI works whether or not `@pigeonmd/core`
 * re-exports the fields yet.
 */
export interface SkillSummaryWithProvenance extends SsotSkillSummary {
  author: string | null
  source: SkillSource | null
  link: string | null
}

/** Central query keys — invalidation always goes through these. */
export const qk = {
  scan: ['scan'] as const,
  skills: ['skills'] as const,
  skill: (slug: string) => ['skill', slug] as const,
  skillFile: (slug: string, path: string) => ['skill', slug, 'file', path] as const,
  syncPlan: ['sync-plan'] as const,
  promotePreview: (source: string, skill: string) => ['promote-preview', source, skill] as const,
  projects: ['projects'] as const,
  projectDetail: (path: string) => ['project-detail', path] as const,
  gitStatus: ['git-status'] as const,
  settings: ['settings'] as const,
  tags: ['tags'] as const,
  userInstructions: ['instructions', 'user'] as const,
  projectInstructions: (path: string) => ['instructions', 'project', path] as const,
}

export function useScan() {
  return useQuery({
    queryKey: qk.scan,
    queryFn: () => api.get<ScanResult>('/api/scan'),
    staleTime: 15_000,
  })
}

export function useSkills() {
  return useQuery({
    queryKey: qk.skills,
    queryFn: () => api.get<SkillSummaryWithProvenance[]>('/api/skills'),
    staleTime: 15_000,
  })
}

export function useTags() {
  return useQuery({
    queryKey: qk.tags,
    queryFn: () => api.get<{ tag: string; count: number }[]>('/api/tags'),
    staleTime: 15_000,
  })
}

export function useSkill(slug: string) {
  return useQuery({
    queryKey: qk.skill(slug),
    queryFn: () => api.get<SsotSkillDetail>(`/api/skills/${slug}`),
  })
}

/** Content of a support file (not SKILL.md). Pass `null` to disable. */
export function useSkillFile(slug: string, path: string | null) {
  return useQuery({
    queryKey: qk.skillFile(slug, path ?? ''),
    queryFn: () =>
      api.get<{ content: string }>(withQuery(`/api/skills/${slug}/file`, { path: path! })),
    enabled: path !== null,
    staleTime: Infinity,
  })
}

export function useSyncPlan(enabled: boolean) {
  return useQuery({
    queryKey: qk.syncPlan,
    queryFn: () => api.get<SyncPlan>('/api/sync/plan'),
    enabled,
    staleTime: 0,
  })
}

export function usePromotePreview(source: string, skill: string | null) {
  return useQuery({
    queryKey: qk.promotePreview(source, skill ?? ''),
    queryFn: () =>
      api.get<PromotePreview>(withQuery('/api/promote/preview', { source, skill: skill! })),
    enabled: skill !== null,
    staleTime: 0,
  })
}

export function useProjects() {
  return useQuery({
    queryKey: qk.projects,
    queryFn: () => api.get<ProjectsResponse>('/api/projects'),
    staleTime: 15_000,
  })
}

export function useProjectDetail(path: string) {
  return useQuery({
    queryKey: qk.projectDetail(path),
    queryFn: () => api.get<ProjectDetailEntry>(withQuery('/api/projects/detail', { path })),
    enabled: path.length > 0,
  })
}

export function useGitStatus() {
  return useQuery({
    queryKey: qk.gitStatus,
    queryFn: () => api.get<GitStatus>('/api/git/status'),
    staleTime: 0,
  })
}

export function useSettings() {
  return useQuery({
    queryKey: qk.settings,
    queryFn: () => api.get<SettingsResponse>('/api/settings'),
  })
}

export function useUserInstructions() {
  return useQuery({
    queryKey: qk.userInstructions,
    queryFn: () => api.get<UserInstructions>('/api/instructions/user'),
    staleTime: 5_000,
  })
}

export function useProjectInstructions(path: string) {
  return useQuery({
    queryKey: qk.projectInstructions(path),
    queryFn: () => api.get<ProjectInstructions>(withQuery('/api/instructions/project', { path })),
    enabled: path.length > 0,
    staleTime: 5_000,
  })
}

/** Invalidate everything — after cross-cutting mutations (promote, sync, …). */
export function useInvalidateAll() {
  const qc = useQueryClient()
  return () => {
    void qc.invalidateQueries()
  }
}
