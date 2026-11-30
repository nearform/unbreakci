import buildServer from '../server.js'

import {
  addPrToProject,
  getPullRequestAndProjectDetails,
  moveCardToProjectColumn
} from '../utils/octokit.js'
import { getDefaultHeaders, newBoardDetails } from './utils.js'

import config from '../../config.js'

jest.mock('../../config.js', () => ({
  __esModule: true,
  default: {
    PORT: 3000,
    APP_ID: 1234,
    APP_KEY: 'key',
    WEBHOOK_SECRET: 'secret',
    PR_AUTHOR: 'dependabot',
    PROJECT_NUMBER: 1,
    COLUMN_NAME: 'unbreakci',
    ESCALATION_LABEL: 'requires-human',
    ESCALATION_COLUMN: 'escalated',
    // A space after the comma, to pin that the list is trimmed.
    PROTECTED_COLUMNS: 'blocked, done',
    CARD_FIELDS: '',
    LOG_LEVEL: 'silent'
  }
}))

jest.mock('../utils/octokit.js', () => ({
  getInstallationToken: async () => 'token',
  addPrToProject: jest.fn(async () => ({
    addProjectV2ItemById: {
      item: { id: 55 }
    }
  })),
  getPullRequestAndProjectDetails: jest.fn(async () => ({
    organization: {
      repository: {
        pullRequest: { id: 11, author: { login: 'dependabot' } }
      },
      projectV2: {
        id: 22,
        field: { id: 33, options: [{ name: 'unbreakci', id: 44 }] }
      }
    }
  })),
  moveCardToProjectColumn: jest.fn()
}))

// Log lines at warn and above are captured so tests can assert on them.
const logs = []
const testServer = buildServer({
  logger: {
    level: 'warn',
    stream: { write: line => logs.push(JSON.parse(line)) }
  }
})

const boardColumns = {
  id: 33,
  options: [
    { name: 'unbreakci', id: 44 },
    { name: 'escalated', id: 66 },
    { name: 'blocked', id: 111 },
    { name: 'done', id: 222 }
  ]
}

// Fake API response for a labelled dependabot PR. `column` is the board column
// its card sits in, or null when it has no card.
const labelledCardIn = column => ({
  organization: {
    repository: {
      pullRequest: {
        id: 11,
        author: { login: 'dependabot' },
        labels: { nodes: [{ name: 'requires-human' }] },
        projectItems: {
          nodes: column
            ? [{ project: { id: 22 }, fieldValueByName: { name: column } }]
            : []
        }
      }
    },
    projectV2: { id: 22, field: boardColumns }
  }
})

const escalatedWhenCardIs = [
  ['not on the board at all', null],
  ['still in the default column the failing-run rule uses', 'unbreakci']
]

// A labelled card is left alone in any non-default column — the escalation and
// protected columns, but also an everyday column a maintainer dragged it into,
// since the label still says a person owns it.
const leftAloneWhenCardIs = [
  ['already in the escalation column', 'escalated'],
  ['in a protected column the team parks cards in', 'blocked'],
  ['in another protected column', 'done'],
  ['in a column that is not protected', 'todo']
]

// Same PR without the escalation label. Removing the label is how a maintainer
// says they have picked the work up, so the card must stay where they left it
// rather than being dragged back to the default column.
const unlabelledCardIn = column => {
  const details = labelledCardIn(column)

  details.organization.repository.pullRequest.labels = {
    nodes: [{ name: 'dependencies' }]
  }

  return details
}

const otherLabelsPullRequestDetails = {
  organization: {
    repository: {
      pullRequest: {
        id: 11,
        author: { login: 'dependabot' },
        labels: { nodes: [{ name: 'dependencies' }, { name: 'javascript' }] },
        projectItems: {
          nodes: [
            { project: { id: 22 }, fieldValueByName: { name: 'unbreakci' } }
          ]
        }
      }
    },
    projectV2: { id: 22, field: boardColumns }
  }
}

const secondPullRequestDetails = {
  organization: {
    repository: {
      pullRequest: { id: 66, author: { login: 'dependabot' } }
    },
    projectV2: {
      id: 77,
      field: { id: 88, options: [{ name: 'unbreakci', id: 99 }] }
    }
  }
}

const defaultBody = {
  action: 'completed',
  installation: { id: 123 },
  repository: {
    owner: { login: 'owner' },
    name: 'repository_name',
    visibility: 'public'
  },
  check_suite: {
    pull_requests: [{ number: 123, author: 'dependabot' }],
    status: 'completed',
    conclusion: 'failure'
  }
}

describe('Check Suite Webhook tests', () => {
  afterEach(() => {
    jest.clearAllMocks()

    config.PR_AUTHOR = 'dependabot'
    config.COLUMN_NAME = 'unbreakci'
    config.ESCALATION_LABEL = 'requires-human'
    config.ESCALATION_COLUMN = 'escalated'
    config.PROTECTED_COLUMNS = 'blocked, done'
    config.CARD_FIELDS = ''
    logs.length = 0
  })

  it.each([
    ['public', undefined, true],
    ['public', 'false', true],
    ['private', 'true', true],
    ['private', 'false', false],
    ['private', undefined, false],
    ['private', null, false],
    ['private', true, false],
    ['private', ['true'], false],
    ['internal', 'true', false],
    [undefined, 'true', false]
  ])(
    'filters %s repositories with support %s',
    async (visibility, support, allowed) => {
      const body = JSON.stringify({
        ...defaultBody,
        repository: {
          ...defaultBody.repository,
          visibility,
          custom_properties:
            support === undefined ? undefined : { hub_supported: support }
        }
      })

      const response = await testServer.inject({
        method: 'POST',
        headers: getDefaultHeaders(body),
        url: '/',
        body
      })

      expect(response.statusCode).toBe(200)
      expect(getPullRequestAndProjectDetails).toHaveBeenCalledTimes(
        allowed ? 1 : 0
      )
      expect(addPrToProject).toHaveBeenCalledTimes(allowed ? 1 : 0)
      expect(moveCardToProjectColumn).toHaveBeenCalledTimes(allowed ? 1 : 0)
    }
  )

  it('returns if no pullRequest associated to check suite', async () => {
    const body = JSON.stringify({
      ...defaultBody,
      check_suite: {
        ...defaultBody.check_suite,
        pull_requests: []
      }
    })

    const response = await testServer.inject({
      method: 'POST',
      headers: getDefaultHeaders(body),
      url: '/',
      body
    })

    expect(addPrToProject).not.toHaveBeenCalled()
    expect(response.statusCode).toBe(200)
  })

  it('returns if check suite is completed and successful', async () => {
    const body = JSON.stringify({
      ...defaultBody,
      check_suite: {
        ...defaultBody.check_suite,
        status: 'completed',
        conclusion: 'success'
      }
    })

    const response = await testServer.inject({
      method: 'POST',
      headers: getDefaultHeaders(body),
      url: '/',
      body
    })

    expect(addPrToProject).not.toHaveBeenCalled()
    expect(response.statusCode).toBe(200)
  })

  it('returns if PR author is invalid', async () => {
    config.PR_AUTHOR = 'not_dependabot'

    const body = JSON.stringify(defaultBody)

    const response = await testServer.inject({
      method: 'POST',
      headers: getDefaultHeaders(body),
      url: '/',
      body
    })

    expect(addPrToProject).not.toHaveBeenCalled()
    expect(response.statusCode).toBe(200)
  })

  it('does not move PR to column if supplied column is invalid', async () => {
    config.COLUMN_NAME = 'not_unbreakci'

    const body = JSON.stringify(defaultBody)

    await testServer.inject({
      method: 'POST',
      headers: getDefaultHeaders(body),
      url: '/',
      body
    })

    expect(addPrToProject).toHaveBeenCalledWith({
      contentId: 11,
      installationToken: 'token',
      projectId: 22
    })
    expect(moveCardToProjectColumn).not.toHaveBeenCalled()
  })

  it('adds failing dependabot PR to the project board', async () => {
    const body = JSON.stringify(defaultBody)

    await testServer.inject({
      method: 'POST',
      headers: getDefaultHeaders(body),
      url: '/',
      body
    })

    expect(addPrToProject).toHaveBeenCalledWith({
      contentId: 11,
      installationToken: 'token',
      projectId: 22
    })
    expect(moveCardToProjectColumn).toHaveBeenCalledWith({
      columnId: 44,
      fieldId: 33,
      installationToken: 'token',
      itemId: 55,
      projectId: 22
    })
  })

  escalatedWhenCardIs.forEach(([state, column]) => {
    it(`escalates a labelled PR whose card is ${state}`, async () => {
      getPullRequestAndProjectDetails.mockResolvedValueOnce(
        labelledCardIn(column)
      )

      const body = JSON.stringify(defaultBody)

      await testServer.inject({
        method: 'POST',
        headers: getDefaultHeaders(body),
        url: '/',
        body
      })

      expect(moveCardToProjectColumn).toHaveBeenCalledWith({
        columnId: 66,
        fieldId: 33,
        installationToken: 'token',
        itemId: 55,
        projectId: 22
      })
    })
  })

  it('escalates a labelled PR whose card is in a renamed default column', async () => {
    config.COLUMN_NAME = 'renamed default'

    getPullRequestAndProjectDetails.mockResolvedValueOnce(
      labelledCardIn('renamed default')
    )

    const body = JSON.stringify(defaultBody)

    await testServer.inject({
      method: 'POST',
      headers: getDefaultHeaders(body),
      url: '/',
      body
    })

    expect(moveCardToProjectColumn).toHaveBeenCalledWith({
      columnId: 66,
      fieldId: 33,
      installationToken: 'token',
      itemId: 55,
      projectId: 22
    })
  })

  // COLUMN_NAME and ESCALATION_COLUMN can be set to the same value.
  it('still adds a PR when the escalation column is the default column', async () => {
    config.ESCALATION_COLUMN = 'unbreakci'

    getPullRequestAndProjectDetails.mockResolvedValueOnce(labelledCardIn(null))

    const body = JSON.stringify(defaultBody)

    await testServer.inject({
      method: 'POST',
      headers: getDefaultHeaders(body),
      url: '/',
      body
    })

    expect(addPrToProject).toHaveBeenCalledWith({
      contentId: 11,
      installationToken: 'token',
      projectId: 22
    })
    expect(moveCardToProjectColumn).toHaveBeenCalledWith({
      columnId: 44,
      fieldId: 33,
      installationToken: 'token',
      itemId: 55,
      projectId: 22
    })
  })

  // The label is gone but the card is still in the escalation column, which is
  // what it looks like when a maintainer picks the work up. Leave it there.
  it('leaves an unlabelled PR alone when its card is already escalated', async () => {
    getPullRequestAndProjectDetails.mockResolvedValueOnce(
      unlabelledCardIn('escalated')
    )

    const body = JSON.stringify(defaultBody)

    await testServer.inject({
      method: 'POST',
      headers: getDefaultHeaders(body),
      url: '/',
      body
    })

    expect(moveCardToProjectColumn).not.toHaveBeenCalled()
  })

  // A card a human parked in a protected column — here "blocked" — stays there,
  // label or no label. Dragging it back to the default column on the next failing run is
  // exactly what the failing-run rule must not do.
  it('leaves an unlabelled PR alone when its card is in a protected column', async () => {
    getPullRequestAndProjectDetails.mockResolvedValueOnce(
      unlabelledCardIn('blocked')
    )

    const body = JSON.stringify(defaultBody)

    await testServer.inject({
      method: 'POST',
      headers: getDefaultHeaders(body),
      url: '/',
      body
    })

    expect(addPrToProject).not.toHaveBeenCalled()
    expect(moveCardToProjectColumn).not.toHaveBeenCalled()
  })

  // A protected column name can contain spaces, and the list tolerates spaces
  // around the commas. From "blocked, done, in review" a card in "in review"
  // stays protected — the space inside the name is kept, the ones around the
  // commas are trimmed.
  it('leaves a PR alone in a multi-word protected column', async () => {
    config.PROTECTED_COLUMNS = 'blocked, done, in review'

    getPullRequestAndProjectDetails.mockResolvedValueOnce(
      unlabelledCardIn('in review')
    )

    const body = JSON.stringify(defaultBody)

    await testServer.inject({
      method: 'POST',
      headers: getDefaultHeaders(body),
      url: '/',
      body
    })

    expect(addPrToProject).not.toHaveBeenCalled()
    expect(moveCardToProjectColumn).not.toHaveBeenCalled()
  })

  // The other side of the rule: a card in a column that is neither the default column, the
  // escalation column nor a protected one was not parked there by a person —
  // GitHub Projects can add a card and set its own status — so it still needs
  // triaging and goes back to the default column. "todo" stands in for a default
  // status an auto-add workflow sets, not a column the team parks cards in.
  it('returns a card in an unmanaged column to the default column', async () => {
    getPullRequestAndProjectDetails.mockResolvedValueOnce(
      unlabelledCardIn('todo')
    )

    const body = JSON.stringify(defaultBody)

    await testServer.inject({
      method: 'POST',
      headers: getDefaultHeaders(body),
      url: '/',
      body
    })

    expect(moveCardToProjectColumn).toHaveBeenCalledWith({
      columnId: 44,
      fieldId: 33,
      installationToken: 'token',
      itemId: 55,
      projectId: 22
    })
  })

  // The label alone protects a labelled card in any non-default column. "blocked"
  // is in the PROTECTED_COLUMNS this suite configures ('blocked, done'), so
  // emptying the list here strips its protection — the card being left alone can
  // then only be the label rule, not a protected column. That is what makes the
  // empty list load-bearing: drop it and the card would be left alone for the
  // wrong reason.
  it('leaves a labelled PR alone by its label when no columns are protected', async () => {
    config.PROTECTED_COLUMNS = ''

    getPullRequestAndProjectDetails.mockResolvedValueOnce(
      labelledCardIn('blocked')
    )

    const body = JSON.stringify(defaultBody)

    await testServer.inject({
      method: 'POST',
      headers: getDefaultHeaders(body),
      url: '/',
      body
    })

    expect(addPrToProject).not.toHaveBeenCalled()
    expect(moveCardToProjectColumn).not.toHaveBeenCalled()
  })

  leftAloneWhenCardIs.forEach(([state, column]) => {
    it(`leaves a labelled PR alone when its card is ${state}`, async () => {
      getPullRequestAndProjectDetails.mockResolvedValueOnce(
        labelledCardIn(column)
      )

      const body = JSON.stringify(defaultBody)

      await testServer.inject({
        method: 'POST',
        headers: getDefaultHeaders(body),
        url: '/',
        body
      })

      expect(addPrToProject).not.toHaveBeenCalled()
      expect(moveCardToProjectColumn).not.toHaveBeenCalled()
    })
  })

  it('does not move the card if the board has no status field', async () => {
    getPullRequestAndProjectDetails.mockResolvedValueOnce({
      organization: {
        repository: {
          pullRequest: { id: 11, author: { login: 'dependabot' } }
        },
        projectV2: { id: 22, field: null }
      }
    })

    const body = JSON.stringify(defaultBody)

    await testServer.inject({
      method: 'POST',
      headers: getDefaultHeaders(body),
      url: '/',
      body
    })

    expect(moveCardToProjectColumn).not.toHaveBeenCalled()
  })

  it('moves a PR carrying labels that are not the configured one', async () => {
    getPullRequestAndProjectDetails.mockResolvedValueOnce(
      otherLabelsPullRequestDetails
    )

    const body = JSON.stringify(defaultBody)

    await testServer.inject({
      method: 'POST',
      headers: getDefaultHeaders(body),
      url: '/',
      body
    })

    expect(moveCardToProjectColumn).toHaveBeenCalledWith({
      columnId: 44,
      fieldId: 33,
      installationToken: 'token',
      itemId: 55,
      projectId: 22
    })
  })

  // If only one of the two settings is filled in, this rule must carry on as it
  // always did. Otherwise the PR is skipped here, ignored by the label rule too,
  // and never reaches the board at all. The card sits in the escalation column,
  // which is left protected only while escalation is configured — with it off,
  // the card is moved to the default column, as it was before protected columns existed.
  it('moves a PR labelled for a human if no label column is configured', async () => {
    config.ESCALATION_COLUMN = ''

    getPullRequestAndProjectDetails.mockResolvedValueOnce(
      labelledCardIn('escalated')
    )

    const body = JSON.stringify(defaultBody)

    await testServer.inject({
      method: 'POST',
      headers: getDefaultHeaders(body),
      url: '/',
      body
    })

    expect(moveCardToProjectColumn).toHaveBeenCalledWith({
      columnId: 44,
      fieldId: 33,
      installationToken: 'token',
      itemId: 55,
      projectId: 22
    })
  })

  it('moves a PR labelled for a human if no label name is configured', async () => {
    config.ESCALATION_LABEL = ''

    getPullRequestAndProjectDetails.mockResolvedValueOnce(
      labelledCardIn('escalated')
    )

    const body = JSON.stringify(defaultBody)

    await testServer.inject({
      method: 'POST',
      headers: getDefaultHeaders(body),
      url: '/',
      body
    })

    expect(moveCardToProjectColumn).toHaveBeenCalledWith({
      columnId: 44,
      fieldId: 33,
      installationToken: 'token',
      itemId: 55,
      projectId: 22
    })
  })

  // The other PRs are still processed, but the delivery is failed so it shows in
  // the App's delivery list and can be redelivered.
  it('still moves the other PRs when one of them throws, then fails', async () => {
    getPullRequestAndProjectDetails
      .mockRejectedValueOnce(new Error('502 Bad Gateway'))
      .mockResolvedValueOnce(secondPullRequestDetails)

    addPrToProject.mockResolvedValueOnce({
      addProjectV2ItemById: { item: { id: 100 } }
    })

    const body = JSON.stringify({
      ...defaultBody,
      check_suite: {
        ...defaultBody.check_suite,
        pull_requests: [
          { number: 123, author: 'dependabot' },
          { number: 456, author: 'dependabot' }
        ]
      }
    })

    const response = await testServer.inject({
      method: 'POST',
      headers: getDefaultHeaders(body),
      url: '/',
      body
    })

    expect(moveCardToProjectColumn).toHaveBeenCalledWith({
      columnId: 99,
      fieldId: 88,
      installationToken: 'token',
      itemId: 100,
      projectId: 77
    })
    expect(response.statusCode).toBe(500)
  })

  // A PR whose column can't be resolved must not stop the rest of the batch.
  it('still moves the other PRs when one has no matching column', async () => {
    getPullRequestAndProjectDetails
      .mockResolvedValueOnce({
        organization: {
          repository: {
            pullRequest: { id: 11, author: { login: 'dependabot' } }
          },
          projectV2: {
            id: 22,
            field: { id: 33, options: [{ name: 'somewhere_else', id: 44 }] }
          }
        }
      })
      .mockResolvedValueOnce(secondPullRequestDetails)

    addPrToProject
      .mockResolvedValueOnce({ addProjectV2ItemById: { item: { id: 55 } } })
      .mockResolvedValueOnce({ addProjectV2ItemById: { item: { id: 100 } } })

    const body = JSON.stringify({
      ...defaultBody,
      check_suite: {
        ...defaultBody.check_suite,
        pull_requests: [
          { number: 123, author: 'dependabot' },
          { number: 456, author: 'dependabot' }
        ]
      }
    })

    await testServer.inject({
      method: 'POST',
      headers: getDefaultHeaders(body),
      url: '/',
      body
    })

    expect(moveCardToProjectColumn).toHaveBeenCalledWith({
      columnId: 99,
      fieldId: 88,
      installationToken: 'token',
      itemId: 100,
      projectId: 77
    })
  })

  // A PR by someone else just gets skipped — the rest of the batch still runs.
  it('still moves the other PRs when one has another author', async () => {
    getPullRequestAndProjectDetails
      .mockResolvedValueOnce({
        organization: {
          repository: {
            pullRequest: { id: 11, author: { login: 'renovate' } }
          }
        }
      })
      .mockResolvedValueOnce(secondPullRequestDetails)

    addPrToProject.mockResolvedValueOnce({
      addProjectV2ItemById: { item: { id: 100 } }
    })

    const body = JSON.stringify({
      ...defaultBody,
      check_suite: {
        ...defaultBody.check_suite,
        pull_requests: [
          { number: 123, author: 'renovate' },
          { number: 456, author: 'dependabot' }
        ]
      }
    })

    await testServer.inject({
      method: 'POST',
      headers: getDefaultHeaders(body),
      url: '/',
      body
    })

    expect(addPrToProject).toHaveBeenCalledTimes(1)
    expect(moveCardToProjectColumn).toHaveBeenCalledWith({
      columnId: 99,
      fieldId: 88,
      installationToken: 'token',
      itemId: 100,
      projectId: 77
    })
  })

  // Leaving an escalated card alone skips that PR — the rest still run.
  it('still moves the other PRs when one is already escalated', async () => {
    getPullRequestAndProjectDetails
      .mockResolvedValueOnce(labelledCardIn('escalated'))
      .mockResolvedValueOnce(secondPullRequestDetails)

    addPrToProject.mockResolvedValueOnce({
      addProjectV2ItemById: { item: { id: 100 } }
    })

    const body = JSON.stringify({
      ...defaultBody,
      check_suite: {
        ...defaultBody.check_suite,
        pull_requests: [
          { number: 123, author: 'dependabot' },
          { number: 456, author: 'dependabot' }
        ]
      }
    })

    await testServer.inject({
      method: 'POST',
      headers: getDefaultHeaders(body),
      url: '/',
      body
    })

    expect(addPrToProject).toHaveBeenCalledTimes(1)
    expect(moveCardToProjectColumn).toHaveBeenCalledWith({
      columnId: 99,
      fieldId: 88,
      installationToken: 'token',
      itemId: 100,
      projectId: 77
    })
  })

  // The reorganised board: one column for both rules, and the names in the
  // config need not match the board's capitalisation.
  describe('with the new board layout', () => {
    const post = async () => {
      const body = JSON.stringify(defaultBody)

      return testServer.inject({
        method: 'POST',
        headers: getDefaultHeaders(body),
        url: '/',
        body
      })
    }

    const movedTo = (columnId, fieldId = 33) => ({
      columnId,
      fieldId,
      installationToken: 'token',
      itemId: 55,
      projectId: 22
    })

    const cardIn = column => ({
      project: { id: 22 },
      fieldValueByName: column ? { name: column } : null
    })

    beforeEach(() => {
      config.COLUMN_NAME = 'Backlog'
      config.ESCALATION_COLUMN = 'Backlog'
      config.PROTECTED_COLUMNS = 'Blocked, Done'
    })

    it.each(['backlog', 'BACKLOG', ' Backlog '])(
      'finds the column when the config says %j and the board says "Backlog"',
      async name => {
        config.COLUMN_NAME = name
        config.ESCALATION_COLUMN = name
        getPullRequestAndProjectDetails.mockResolvedValueOnce(newBoardDetails())

        await post()

        expect(moveCardToProjectColumn).toHaveBeenCalledWith(movedTo(501))
      }
    )

    it('finds the column when the board is lower case and the config is not', async () => {
      getPullRequestAndProjectDetails.mockResolvedValueOnce(
        newBoardDetails({
          field: { id: 33, options: [{ name: 'backlog', id: 601 }] }
        })
      )

      await post()

      expect(moveCardToProjectColumn).toHaveBeenCalledWith(movedTo(601))
    })

    it.each([
      ['an unlabelled', []],
      ['a labelled', ['requires-human']]
    ])('puts %s PR with no card in Backlog', async (_, labels) => {
      getPullRequestAndProjectDetails.mockResolvedValueOnce(
        newBoardDetails({ labels })
      )

      await post()

      expect(addPrToProject).toHaveBeenCalledTimes(1)
      expect(moveCardToProjectColumn).toHaveBeenCalledWith(movedTo(501))
    })

    // The board says "Blocked" and "Done"; the cards here report other
    // capitalisations to pin that the protected list is matched without case.
    it.each([
      ['blocked', []],
      ['DONE', []],
      ['Blocked', ['requires-human']],
      ['Done', ['requires-human']]
    ])('leaves a card in %s alone (labels: %j)', async (column, labels) => {
      getPullRequestAndProjectDetails.mockResolvedValueOnce(
        newBoardDetails({ labels, items: [cardIn(column)] })
      )

      const response = await post()

      expect(addPrToProject).not.toHaveBeenCalled()
      expect(moveCardToProjectColumn).not.toHaveBeenCalled()
      expect(response.statusCode).toBe(200)
    })

    it('returns an unlabelled card in an unprotected column to Backlog', async () => {
      getPullRequestAndProjectDetails.mockResolvedValueOnce(
        newBoardDetails({ items: [cardIn('In Progress')] })
      )

      await post()

      expect(moveCardToProjectColumn).toHaveBeenCalledWith(movedTo(501))
    })

    // Listing the default column as protected must not stop escalation out of
    // it, whatever the capitalisation.
    it('still escalates a labelled card in a default column that is also protected', async () => {
      config.COLUMN_NAME = 'backlog'
      config.ESCALATION_COLUMN = 'in progress'
      config.PROTECTED_COLUMNS = 'Backlog, Blocked'

      getPullRequestAndProjectDetails.mockResolvedValueOnce(
        newBoardDetails({
          labels: ['requires-human'],
          items: [cardIn('Backlog')]
        })
      )

      await post()

      expect(moveCardToProjectColumn).toHaveBeenCalledWith(movedTo(504))
    })

    describe('and CARD_FIELDS set', () => {
      beforeEach(() => {
        config.CARD_FIELDS = 'Work type=Chore, Stream=Hub'
      })

      it('sets the fields on a new card, then its status', async () => {
        getPullRequestAndProjectDetails.mockResolvedValueOnce(newBoardDetails())

        const response = await post()

        expect(moveCardToProjectColumn).toHaveBeenCalledTimes(3)
        expect(moveCardToProjectColumn).toHaveBeenNthCalledWith(
          1,
          movedTo(312, 301)
        )
        expect(moveCardToProjectColumn).toHaveBeenNthCalledWith(
          2,
          movedTo(411, 401)
        )
        expect(moveCardToProjectColumn).toHaveBeenNthCalledWith(3, movedTo(501))
        expect(logs).toHaveLength(0)
        expect(response.statusCode).toBe(200)
      })

      it.each([
        ['in another column', 'In Progress'],
        ['with no status', null]
      ])(
        'does not touch the fields of a card already on the board %s',
        async (_, column) => {
          getPullRequestAndProjectDetails.mockResolvedValueOnce(
            newBoardDetails({ items: [cardIn(column)] })
          )

          await post()

          expect(moveCardToProjectColumn).toHaveBeenCalledTimes(1)
          expect(moveCardToProjectColumn).toHaveBeenCalledWith(movedTo(501))
        }
      )

      it('still sets the fields when the status column is missing', async () => {
        config.COLUMN_NAME = 'nowhere'
        getPullRequestAndProjectDetails.mockResolvedValueOnce(newBoardDetails())

        await post()

        expect(moveCardToProjectColumn).toHaveBeenCalledTimes(2)
        expect(moveCardToProjectColumn).toHaveBeenCalledWith(movedTo(312, 301))
        expect(moveCardToProjectColumn).toHaveBeenCalledWith(movedTo(411, 401))
      })

      it('warns and still moves the card when the board returns no fields', async () => {
        getPullRequestAndProjectDetails.mockResolvedValueOnce(
          newBoardDetails({ fields: null })
        )

        const response = await post()

        expect(moveCardToProjectColumn).toHaveBeenCalledTimes(1)
        expect(moveCardToProjectColumn).toHaveBeenCalledWith(movedTo(501))
        expect(logs.filter(line => line.level === 40)).toHaveLength(2)
        expect(response.statusCode).toBe(200)
      })

      it('warns about a missing field and still sets the rest', async () => {
        config.CARD_FIELDS = 'Priority=High, Stream=Hub'
        getPullRequestAndProjectDetails.mockResolvedValueOnce(newBoardDetails())

        const response = await post()

        expect(moveCardToProjectColumn).toHaveBeenCalledTimes(2)
        expect(moveCardToProjectColumn).toHaveBeenCalledWith(movedTo(411, 401))
        expect(moveCardToProjectColumn).toHaveBeenCalledWith(movedTo(501))
        expect(logs).toEqual([
          expect.objectContaining({
            level: 40,
            msg: expect.stringContaining('"Priority"')
          })
        ])
        expect(response.statusCode).toBe(200)
      })

      it('warns about a missing option and still sets the rest', async () => {
        config.CARD_FIELDS = 'Work type=Bug, Stream=Hub'
        getPullRequestAndProjectDetails.mockResolvedValueOnce(newBoardDetails())

        const response = await post()

        expect(moveCardToProjectColumn).toHaveBeenCalledTimes(2)
        expect(moveCardToProjectColumn).toHaveBeenCalledWith(movedTo(411, 401))
        expect(moveCardToProjectColumn).toHaveBeenCalledWith(movedTo(501))
        expect(logs).toEqual([
          expect.objectContaining({
            level: 40,
            msg: expect.stringContaining('"Bug"')
          })
        ])
        expect(response.statusCode).toBe(200)
      })

      it('logs a failed field write and still moves the card', async () => {
        moveCardToProjectColumn.mockRejectedValueOnce(new Error('502'))
        getPullRequestAndProjectDetails.mockResolvedValueOnce(newBoardDetails())

        const response = await post()

        expect(moveCardToProjectColumn).toHaveBeenCalledTimes(3)
        expect(moveCardToProjectColumn).toHaveBeenLastCalledWith(movedTo(501))
        expect(logs).toEqual([
          expect.objectContaining({
            level: 50,
            msg: expect.stringContaining('"Work type"')
          })
        ])
        expect(response.statusCode).toBe(200)
      })
    })
  })
})
