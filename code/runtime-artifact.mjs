/**
 * Runtime release artifact naming shared by the release scripts.
 *
 * Debian versions sort prereleases before the final release with `~`, so semver
 * `0.5.0-rc1` becomes `0.5.0~rc1` in the package file name and control metadata.
 */
export function debianVersion(version) {
  return version.replace(/-/g, '~')
}

export function debFileName(version) {
  return `fluyt-runtime_${debianVersion(version)}_amd64.deb`
}
