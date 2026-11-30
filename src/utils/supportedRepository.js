export default function isSupportedRepository(repository) {
  return (
    repository.visibility === 'public' ||
    (repository.visibility === 'private' &&
      repository.custom_properties?.hub_supported === 'true')
  )
}
