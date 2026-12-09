export const COLLEGE_PRO_AFFILIATIONS_KEY = 'collegeProAffiliations'

export type CollegeAffiliations = Record<string, string | null>

export function readCollegeAffiliations(value: unknown): CollegeAffiliations {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  return Object.fromEntries(Object.entries(value).filter(([college, pro]) =>
    college.length > 0 && (pro === null || (typeof pro === 'string' && pro.length > 0)),
  ))
}

/** Explicit commissioner choices (including unassigned teams) override the existing one-to-one map. */
export function effectiveCollegeAffiliations(input: {
  proKeys: ReadonlySet<string>
  collegeKeys: ReadonlySet<string>
  primary: Readonly<Record<string, string>>
  saved: CollegeAffiliations
}): CollegeAffiliations {
  const { proKeys, collegeKeys, primary, saved } = input
  const result = new Map<string, string | null>()
  for (const [pro, college] of Object.entries(primary)) {
    if (proKeys.has(pro) && collegeKeys.has(college)) result.set(college, pro)
  }
  for (const [college, pro] of Object.entries(saved)) {
    if (collegeKeys.has(college)) result.set(college, pro !== null && proKeys.has(pro) ? pro : null)
  }
  return Object.fromEntries(result)
}
