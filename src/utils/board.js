import config from '../../config.js'
import { moveCardToProjectColumn } from './octokit.js'

// Board names are matched without regard to case or surrounding spaces, so a
// status renamed from "backlog" to "Backlog" keeps working. Anything that is
// not a non-empty string never matches: a card with no status has no name, and
// a field that is not a single select comes back from the API as `{}`.
function sameName(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') {
    return false
  }

  const left = a.trim().toLowerCase()
  const right = b.trim().toLowerCase()

  return left !== '' && left === right
}

function findByName(items, name) {
  return (items ?? []).find(item => sameName(item?.name, name))
}

// "Blocked, Done" -> ['Blocked', 'Done']
function parseList(value) {
  return (value ?? '')
    .split(',')
    .map(entry => entry.trim())
    .filter(Boolean)
}

// "Work type=Chore, Stream=Hub" ->
// [{ field: 'Work type', option: 'Chore' }, { field: 'Stream', option: 'Hub' }]
// A pair with no "=", no field or no option is skipped.
function parseCardFields(value) {
  return parseList(value).flatMap(pair => {
    const separator = pair.indexOf('=')

    if (separator === -1) {
      return []
    }

    const field = pair.slice(0, separator).trim()
    const option = pair.slice(separator + 1).trim()

    return field && option ? [{ field, option }] : []
  })
}

// Sets the CARD_FIELDS single-select values on a card the automation has just
// added. Nothing here may stop the status move that follows: a field or option
// the board doesn't have is warned about, and a failed write is logged, then
// the rest carries on.
async function setCardFields({ installationToken, projectV2, itemId, log }) {
  for (const { field, option } of parseCardFields(config.CARD_FIELDS)) {
    const boardField = findByName(projectV2.fields?.nodes, field)

    if (!boardField) {
      log.warn(
        `Project number ${config.PROJECT_NUMBER} has no single-select field named ${JSON.stringify(field)}, so it was not set on the card.`
      )

      continue
    }

    const boardOption = findByName(boardField.options, option)

    if (!boardOption) {
      log.warn(
        `The ${JSON.stringify(boardField.name)} field on project number ${config.PROJECT_NUMBER} has no option named ${JSON.stringify(option)}, so it was not set on the card.`
      )

      continue
    }

    try {
      await moveCardToProjectColumn({
        installationToken,
        projectId: projectV2.id,
        itemId,
        columnId: boardOption.id,
        fieldId: boardField.id
      })
    } catch (err) {
      log.error(
        { err },
        `Failed to set the ${JSON.stringify(boardField.name)} field to ${JSON.stringify(boardOption.name)} on project number ${config.PROJECT_NUMBER}. Continuing.`
      )
    }
  }
}

export { findByName, parseCardFields, parseList, sameName, setCardFields }
