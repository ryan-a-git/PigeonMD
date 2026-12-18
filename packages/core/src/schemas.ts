import { z } from 'zod'

// ---------------------------------------------------------------- manifest

export const TargetMode = z.enum(['symlink', 'copy'])
export type TargetMode = z.infer<typeof TargetMode>

export const TargetDef = z.object({
  path: z.string().min(1),
  enabled: z.boolean().default(true),
  /**
   * symlink (default): `<path>/<slug>` → SSOT dir. copy: `<path>/<slug>.md` is a plain copy of
   * the skill's SKILL.md, for harnesses that only read real files — T3 Code's GLM agent reads
   * ~/.claude/commands/*.md and skips symlinks. Copies go stale when the SSOT changes; a sync
   * rewrites them.
   */
  mode: TargetMode.default('symlink'),
  /** User-level instructions file this harness reads (e.g. ~/.claude/CLAUDE.md). Absent = not managed. */
  instructions: z.string().min(1).optional(),
  /** Project-level instructions filename this harness reads (CLAUDE.md, AGENTS.md, GEMINI.md). */
  project_file: z.string().min(1).optional(),
})
export type TargetDef = z.infer<typeof TargetDef>

export const ManifestDefaults = z.object({
  new_skills: z.enum(['all', 'none']).default('all'),
  auto_push: z.boolean().default(false),
  backup_retention_days: z.number().int().min(0).default(0),
  dev_roots: z.array(z.string()).min(1).default(['~/dev', '~/projects', '~/code', '~/src', '~/repos']),
})

export const ManifestSchema = z.object({
  targets: z.record(z.string(), TargetDef),
  aliases: z.record(z.string(), z.string()).default({}),
  routing: z.record(z.string(), z.array(z.string())).default({}),
  defaults: ManifestDefaults.default({}),
})
export type Manifest = z.infer<typeof ManifestSchema>

export const NewTargetDef = z.object({
  key: z
    .string()
    .regex(/^[a-z][a-z0-9-]*$/, 'target key must be lowercase letters/digits/dashes'),
  path: z.string().min(1),
  enabled: z.boolean().default(true),
  mode: TargetMode.default('symlink'),
  instructions: z.string().min(1).optional(),
  project_file: z.string().min(1).optional(),
})

// ---------------------------------------------------------------- projects

export const ProjectEntry = z.object({
  name: z.string().min(1),
  path: z.string().min(1),
  addedAt: z.string(),
})
export type ProjectEntry = z.infer<typeof ProjectEntry>

export const ProjectsFile = z.object({
  projects: z.array(ProjectEntry).default([]),
  /** Realpaths the user removed — auto-detection must not resurrect them. */
  ignored: z.array(z.string()).default([]),
})

export const AddProjectRequest = z.object({
  path: z.string().min(1),
  name: z.string().min(1).optional(),
})

// ---------------------------------------------------------------- skills

// Provenance fields (author/source/link) are optional free-form metadata.
// `link` stays a plain string (NOT z.string().url()) on purpose: a malformed
// link must not make the whole frontmatter unparsable — the UI lints it instead.
export const SkillSourceSchema = z.enum(['github', 'internal'])
export type SkillSource = z.infer<typeof SkillSourceSchema>

export const TAG_RE = /^[a-z0-9][a-z0-9-]*$/

/** Tag as written by the UI: a lowercase slug. Read side stays lenient (see below). */
export const TagSchema = z.string().regex(TAG_RE, 'tags are lowercase letters, digits, dashes')

/** Normalize a free-form tag into slug form; null when nothing survives. */
export function normalizeTag(raw: string): string | null {
  const t = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return t.length > 0 ? t : null
}

export const SkillFrontmatterSchema = z
  .object({
    name: z.string().min(1),
    description: z.string().default(''),
    author: z.string().optional(),
    source: SkillSourceSchema.optional(),
    link: z.string().optional(),
    // lenient on read (a hand-written `tags: [SEO]` must not make the doc unparsable);
    // the UI and createSsotSkill write normalized slugs
    tags: z.array(z.string()).optional(),
    /** Derived on save: library slugs this skill's body references (a workflow's steps). */
    uses: z.array(z.string()).optional(),
  })
  .passthrough()
export type SkillFrontmatter = z.infer<typeof SkillFrontmatterSchema>

export const CreateSkillRequest = z.object({
  name: z.string().min(1),
  description: z.string().default(''),
  body: z.string().default(''),
  slug: z.string().optional(),
  author: z.string().optional(),
  source: SkillSourceSchema.optional(),
  link: z.string().optional(),
  tags: z.array(TagSchema).optional(),
})

export const SetTagsRequest = z.object({
  tags: z.array(z.string()),
})

export const SaveDocRequest = z.object({
  text: z.string(),
})

export const RoutingUpdateRequest = z.object({
  targets: z.array(z.string()),
})

export const WriteFileRequest = z.object({
  content: z.string(),
})

// ---------------------------------------------------------------- promote / sync

export const PromoteRequest = z.object({
  source: z.string().min(1),
  skill: z.string().min(1),
  targets: z.array(z.string()).optional(),
})

export const ProjectPromoteRequest = z.object({
  projectPath: z.string().min(1),
  dir: z.string().min(1),
  skill: z.string().min(1),
})

export const PublishRequest = z.object({
  slug: z.string().min(1),
  projectPath: z.string().min(1),
  dir: z.string().min(1),
})

// ---------------------------------------------------------------- instructions

export const SaveInstructionsRequest = z.object({
  text: z.string(),
})

export const AdoptInstructionsRequest = z.object({
  /** Target whose existing file becomes the base of the new source. */
  base: z.string().min(1),
})

export const ProjectInstructionsFile = z.enum(['AGENTS.md', 'CLAUDE.md'])
export type ProjectInstructionsFile = z.infer<typeof ProjectInstructionsFile>

export const SaveProjectInstructionsRequest = z.object({
  projectPath: z.string().min(1),
  file: ProjectInstructionsFile,
  text: z.string(),
})

export const LinkProjectInstructionsRequest = z.object({
  projectPath: z.string().min(1),
  /** Which existing file wins as the shared base when both exist. */
  base: ProjectInstructionsFile.default('AGENTS.md'),
})

// ---------------------------------------------------------------- git

export const CommitRequest = z.object({
  message: z.string().trim().min(1).max(4096),
  push: z.boolean().default(false),
})

// ---------------------------------------------------------------- lints

export const DESCRIPTION_SOFT_LIMIT = 800

export function lintDescription(description: string): { ok: boolean; message: string } {
  if (description.trim().length === 0) {
    return { ok: false, message: 'description is empty — skills trigger off this text' }
  }
  if (description.length > DESCRIPTION_SOFT_LIMIT) {
    return {
      ok: false,
      message: `description is ${description.length} chars (over ${DESCRIPTION_SOFT_LIMIT}) — very long descriptions hurt trigger reliability`,
    }
  }
  return { ok: true, message: '' }
}

export const GitHubRemote = z.string().trim().max(256).regex(
  /^(?:https:\/\/github\.com\/|git@github\.com:)[a-zA-Z0-9][a-zA-Z0-9-]{0,38}\/(?!\.{1,2}$)[a-zA-Z0-9_.-]{1,104}$/,
  'Enter a GitHub HTTPS or SSH repository URL without credentials.',
)
export const RemoteRequest = z.object({ url: GitHubRemote }).strict()
export const RestoreRequest = RemoteRequest.extend({ confirm: z.literal(true) })
export const PushRequest = z.object({}).strict()
