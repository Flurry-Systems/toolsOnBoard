// Where agencies' admins and managers get help with the app.
// New hires never see this: they contact their own agency (their emails come
// from their manager, and replies go back to the manager).
export const FLURRY_SUPPORT_EMAIL = 'contact@flurrysystems.com'

// A mailto: link with the agency's name already in the subject, so Flurry
// Systems knows who's asking.
export function supportMailto(agencyName) {
  const subject = agencyName ? `Help with onboarding: ${agencyName}` : 'Help with onboarding'
  return `mailto:${FLURRY_SUPPORT_EMAIL}?subject=${encodeURIComponent(subject)}`
}
