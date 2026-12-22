/**
 * SCIM_GROUPS: the identity provider's groups as project roles, "Group name=project:role,project:role;Other=...".
 * Names match case-insensitively; roles are viewer, editor or admin.
 */
export function parseScimGroups(raw: string) {
  const out: Record<string, { project: string; role: 'viewer' | 'editor' | 'admin' }[]> = {}
  for (const entry of raw.split(';')) {
    const i = entry.lastIndexOf('=')
    if (i <= 0) continue
    const name = entry.slice(0, i).trim().toLowerCase()
    for (const grant of entry.slice(i + 1).split(',')) {
      const [project, role] = grant.split(':').map((x) => x.trim())
      if (!project || !role || !['viewer', 'editor', 'admin'].includes(role)) throw new Error(`SCIM_GROUPS: "${grant}" is not project:viewer|editor|admin`)
      out[name] = [...(out[name] ?? []), { project, role: role as 'viewer' | 'editor' | 'admin' }]
    }
  }
  return out
}
