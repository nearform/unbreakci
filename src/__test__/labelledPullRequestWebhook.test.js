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
      repository: { pullRequest: { id: 11, author: { login: 'dependabot' } } },
      projectV2: {
        id: 22,
        field: { id: 33, options: [{ name: 'escalated', id: 44 }] }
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

// Fake API response for a labelled dependabot PR. `column` is the board column
// its card sits in, or null when it has no card.
const detailsWithCardIn = column => ({
  organization: {
    repository: {
      pullRequest: {
        id: 11,
        author: { login: 'dependabot' },
        projectItems: {
          nodes: column
            ? [{ project: { id: 22 }, fieldValueByName: { name: column } }]
            : []
        }
      }
    },
    projectV2: {
      id: 22,
      field: { id: 33, options: [{ name: 'escalated', id: 44 }] }
    }
  }
})

// The columns a card can be in, grouped by whether this rule moves it.
const movedWhenCardIs = [['still in the default column', 'unbreakci']]

const leftAloneWhenCardIs = [
  ['already in the escalation column', 'escalated'],
  ['in a column someone moved it to on purpose', 'in progress']
]

const defaultBody = {
  action: 'labeled',
  installation: { id: 123 },
  repository: {
    owner: { login: 'owner' },
    name: 'repository_name',
    visibility: 'public'
  },
  label: { name: 'requires-human' },
  pull_request: {
    number: 123,
    state: 'open',
    merged: false,
    user: { login: 'dependabot[bot]' }
  }
}

const inject = async body =>
  testServer.inject({
    method: 'POST',
    headers: getDefaultHeaders(body),
    url: '/',
    body
  })

describe('Labelled Pull Request Webhook tests', () => {
  afterEach(() => {
    jest.clearAllMocks()

    config.ESCALATION_LABEL = 'requires-human'
    config.ESCALATION_COLUMN = 'escalated'
    config.COLUMN_NAME = 'unbreakci'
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
      const response = await inject(
        JSON.stringify({
          ...defaultBody,
          repository: {
            ...defaultBody.repository,
            visibility,
            custom_properties:
              support === undefined ? undefined : { hub_supported: support }
          }
        })
      )

      expect(response.statusCode).toBe(200)
      expect(getPullRequestAndProjectDetails).toHaveBeenCalledTimes(
        allowed ? 1 : 0
      )
      expect(addPrToProject).toHaveBeenCalledTimes(allowed ? 1 : 0)
      expect(moveCardToProjectColumn).toHaveBeenCalledTimes(allowed ? 1 : 0)
    }
  )

  it('returns if no label name is configured', async () => {
    config.ESCALATION_LABEL = ''

    const response = await inject(JSON.stringify(defaultBody))

    expect(addPrToProject).not.toHaveBeenCalled()
    expect(moveCardToProjectColumn).not.toHaveBeenCalled()
    expect(response.statusCode).toBe(200)
  })

  it('returns if no label column name is configured', async () => {
    config.ESCALATION_COLUMN = ''

    const response = await inject(JSON.stringify(defaultBody))

    expect(addPrToProject).not.toHaveBeenCalled()
    expect(response.statusCode).toBe(200)
  })

  it('returns if the label is not the configured one', async () => {
    const response = await inject(
      JSON.stringify({ ...defaultBody, label: { name: 'documentation' } })
    )

    expect(addPrToProject).not.toHaveBeenCalled()
    expect(response.statusCode).toBe(200)
  })

  it('returns if the payload carries no label', async () => {
    const body = { ...defaultBody }
    delete body.label

    const response = await inject(JSON.stringify(body))

    expect(addPrToProject).not.toHaveBeenCalled()
    expect(response.statusCode).toBe(200)
  })

  it('returns if the pull request author is not the monitored one', async () => {
    const response = await inject(
      JSON.stringify({
        ...defaultBody,
        pull_request: {
          ...defaultBody.pull_request,
          user: { login: 'a_human' }
        }
      })
    )

    expect(addPrToProject).not.toHaveBeenCalled()
    expect(moveCardToProjectColumn).not.toHaveBeenCalled()
    expect(response.statusCode).toBe(200)
  })

  it('returns if the pull request is already closed', async () => {
    const response = await inject(
      JSON.stringify({
        ...defaultBody,
        pull_request: { ...defaultBody.pull_request, state: 'closed' }
      })
    )

    expect(addPrToProject).not.toHaveBeenCalled()
    expect(response.statusCode).toBe(200)
  })

  // The card still goes on the board — a card with no Status is visible, no card
  // at all is not.
  it('adds the PR to the board even if the column is not found', async () => {
    config.ESCALATION_COLUMN = 'not_a_column'

    const response = await inject(JSON.stringify(defaultBody))

    expect(addPrToProject).toHaveBeenCalledWith({
      contentId: 11,
      installationToken: 'token',
      projectId: 22
    })
    expect(moveCardToProjectColumn).not.toHaveBeenCalled()
    expect(response.statusCode).toBe(200)
  })

  it('does not move the PR if the board has no status field', async () => {
    getPullRequestAndProjectDetails.mockResolvedValueOnce({
      organization: {
        repository: {
          pullRequest: { id: 11, author: { login: 'dependabot' } }
        },
        projectV2: { id: 22, field: null }
      }
    })

    const response = await inject(JSON.stringify(defaultBody))

    expect(addPrToProject).toHaveBeenCalled()
    expect(moveCardToProjectColumn).not.toHaveBeenCalled()
    expect(response.statusCode).toBe(200)
  })

  it('does not move the PR if the status field has no options', async () => {
    getPullRequestAndProjectDetails.mockResolvedValueOnce({
      organization: {
        repository: {
          pullRequest: { id: 11, author: { login: 'dependabot' } }
        },
        projectV2: { id: 22, field: { id: 33 } }
      }
    })

    const response = await inject(JSON.stringify(defaultBody))

    expect(addPrToProject).toHaveBeenCalled()
    expect(moveCardToProjectColumn).not.toHaveBeenCalled()
    expect(response.statusCode).toBe(200)
  })

  it('moves a labelled PR to the configured column', async () => {
    await inject(JSON.stringify(defaultBody))

    // Asserted so a lookup against the wrong PR, repo or project would fail the
    // test rather than quietly receive the canned response below.
    expect(getPullRequestAndProjectDetails).toHaveBeenCalledWith({
      installationToken: 'token',
      ownerLogin: 'owner',
      projectNumber: 1,
      pullRequestNumber: 123,
      repositoryName: 'repository_name'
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

  it('picks the column by name from a board with several columns', async () => {
    getPullRequestAndProjectDetails.mockResolvedValueOnce({
      organization: {
        repository: {
          pullRequest: { id: 11, author: { login: 'dependabot' } }
        },
        projectV2: {
          id: 22,
          field: {
            id: 33,
            options: [
              { name: 'unbreakci', id: 1111 },
              { name: 'Todo', id: 2222 },
              { name: 'escalated', id: 3333 },
              { name: 'Done', id: 4444 }
            ]
          }
        }
      }
    })

    await inject(JSON.stringify(defaultBody))

    expect(moveCardToProjectColumn).toHaveBeenCalledWith({
      columnId: 3333,
      fieldId: 33,
      installationToken: 'token',
      itemId: 55,
      projectId: 22
    })
  })

  // Asserts at the routing level: an `unlabeled` action must never reach the
  // label handler, so removing a label cannot move a card.
  it('does not move any card when the label is removed', async () => {
    const response = await inject(
      JSON.stringify({ ...defaultBody, action: 'unlabeled' })
    )

    expect(addPrToProject).not.toHaveBeenCalled()
    expect(moveCardToProjectColumn).not.toHaveBeenCalled()
    expect(response.statusCode).toBe(200)
  })

  // Re-applying the label must not undo a maintainer's triage. Only a card
  // still in COLUMN_NAME, or no card at all, is this rule's to move.
  movedWhenCardIs.forEach(([state, column]) => {
    it(`moves a labelled PR whose card is ${state}`, async () => {
      getPullRequestAndProjectDetails.mockResolvedValueOnce(
        detailsWithCardIn(column)
      )

      const response = await inject(JSON.stringify(defaultBody))

      expect(moveCardToProjectColumn).toHaveBeenCalled()
      expect(response.statusCode).toBe(200)
    })
  })

  leftAloneWhenCardIs.forEach(([state, column]) => {
    it(`leaves a labelled PR alone when its card is ${state}`, async () => {
      getPullRequestAndProjectDetails.mockResolvedValueOnce(
        detailsWithCardIn(column)
      )

      const response = await inject(JSON.stringify(defaultBody))

      expect(addPrToProject).not.toHaveBeenCalled()
      expect(moveCardToProjectColumn).not.toHaveBeenCalled()
      expect(response.statusCode).toBe(200)
    })
  })

  // A wrong PROJECT_NUMBER comes back as a NOT_FOUND, which octokit throws as a
  // GraphqlResponseError. Redelivering would fail the same way, so warn and stop.
  it('warns and stops when GitHub says something is missing', async () => {
    const err = new Error('Could not resolve to a ProjectV2 with the number 9.')
    err.name = 'GraphqlResponseError'
    getPullRequestAndProjectDetails.mockRejectedValueOnce(err)

    const response = await inject(JSON.stringify(defaultBody))

    expect(addPrToProject).not.toHaveBeenCalled()
    expect(moveCardToProjectColumn).not.toHaveBeenCalled()
    expect(response.statusCode).toBe(200)
  })

  it('fails the delivery when the read fails for any other reason', async () => {
    getPullRequestAndProjectDetails.mockRejectedValueOnce(
      new Error('socket hang up')
    )

    const response = await inject(JSON.stringify(defaultBody))

    expect(addPrToProject).not.toHaveBeenCalled()
    expect(response.statusCode).toBe(500)
  })

  describe('with the new board layout', () => {
    const post = () => inject(JSON.stringify(defaultBody))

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
    })

    it.each(['backlog', 'BACKLOG', ' Backlog '])(
      'finds the column when the config says %j and the board says "Backlog"',
      async name => {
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

    it('leaves a card alone in a column that is not the default one', async () => {
      getPullRequestAndProjectDetails.mockResolvedValueOnce(
        newBoardDetails({ items: [cardIn('in progress')] })
      )

      const response = await post()

      expect(addPrToProject).not.toHaveBeenCalled()
      expect(moveCardToProjectColumn).not.toHaveBeenCalled()
      expect(response.statusCode).toBe(200)
    })

    it('moves a card whose column differs from the default only by case', async () => {
      getPullRequestAndProjectDetails.mockResolvedValueOnce(
        newBoardDetails({ items: [cardIn('backlog')] })
      )

      await post()

      expect(moveCardToProjectColumn).toHaveBeenCalledWith(movedTo(501))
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
        ['in the default column', 'Backlog'],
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

      it.each([
        ['the status column is missing', undefined, 'nowhere'],
        ['the board has no status field', null, 'Backlog'],
        ['the status field has no options', { id: 33 }, 'Backlog']
      ])('still sets the fields when %s', async (_, field, column) => {
        config.ESCALATION_COLUMN = column
        getPullRequestAndProjectDetails.mockResolvedValueOnce(
          newBoardDetails({ field })
        )

        const response = await post()

        expect(moveCardToProjectColumn).toHaveBeenCalledTimes(2)
        expect(moveCardToProjectColumn).toHaveBeenCalledWith(movedTo(312, 301))
        expect(moveCardToProjectColumn).toHaveBeenCalledWith(movedTo(411, 401))
        expect(response.statusCode).toBe(200)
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
