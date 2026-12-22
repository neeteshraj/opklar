/**
 * SCIM_GROUPS: the identity provider's groups as project roles, "Group name=project:role,project:role;Other=...".
 * Names match case-insensitively; a role is viewer, editor, admin or the id of one the project made (r_...).
 */
export function parseScimGroups(raw: string) {
  const out: Record<string, { project: string; role: string }[]> = {}
  for (const entry of raw.split(';')) {
    const i = entry.lastIndexOf('=')
    if (i <= 0) continue
    const name = entry.slice(0, i).trim().toLowerCase()
    for (const grant of entry.slice(i + 1).split(',')) {
      const [project, role] = grant.split(':').map((x) => x.trim())
      if (!project || !role || !/^[a-z0-9_]{1,40}$/.test(role)) throw new Error(`SCIM_GROUPS: "${grant}" is not project:role (viewer, editor, admin or a role id)`)
      out[name] = [...(out[name] ?? []), { project, role }]
    }
  }
  return out
}
