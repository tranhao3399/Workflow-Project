interface PasswordVersioned {
  passwordVersion?: number;
}

/** Missing versions represent credentials/sessions created before versioning was introduced. */
export function hasCurrentPasswordVersion(user: PasswordVersioned, session: PasswordVersioned): boolean {
  return (user.passwordVersion ?? 0) === (session.passwordVersion ?? 0);
}
