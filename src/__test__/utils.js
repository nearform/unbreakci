import { createHmac } from 'crypto'

function getDefaultHeaders(body, secret = process.env.WEBHOOK_SECRET) {
  const hash = createHmac('sha256', secret)
  hash.update(body)

  return {
    'content-type': 'application/json',
    'x-hub-signature-256': `sha256=${hash.digest('hex')}`
  }
}

// The reorganised board. The first field node is `{}`, which is how the API
// returns a field that is not a single select. Names differ from the config in
// case on purpose ("stream", "HUB").
const newBoardStatus = {
  id: 33,
  options: [
    { name: 'Backlog', id: 501 },
    { name: 'Blocked', id: 502 },
    { name: 'Done', id: 503 },
    { name: 'In Progress', id: 504 }
  ]
}

const newBoardFields = {
  nodes: [
    {},
    {
      id: 301,
      name: 'Work type',
      options: [
        { name: 'Feature', id: 311 },
        { name: 'Chore', id: 312 }
      ]
    },
    { id: 401, name: 'stream', options: [{ name: 'HUB', id: 411 }] }
  ]
}

// Fake API response for a dependabot PR on the reorganised board. `items` are
// the PR's project cards and `labels` its label names. Pass `field: null` or
// `fields: null` for a board missing the Status field or the fields list.
const newBoardDetails = ({
  items = [],
  labels = [],
  field = newBoardStatus,
  fields = newBoardFields
} = {}) => ({
  organization: {
    repository: {
      pullRequest: {
        id: 11,
        author: { login: 'dependabot' },
        labels: { nodes: labels.map(name => ({ name })) },
        projectItems: { nodes: items }
      }
    },
    projectV2: { id: 22, field, fields }
  }
})

export { getDefaultHeaders, newBoardDetails }
