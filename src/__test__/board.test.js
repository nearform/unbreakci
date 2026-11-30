import {
  findByName,
  parseCardFields,
  parseList,
  sameName
} from '../utils/board.js'

jest.mock('../utils/octokit.js', () => ({
  moveCardToProjectColumn: jest.fn()
}))

describe('board helpers', () => {
  describe('sameName', () => {
    it.each([
      ['Backlog', 'Backlog'],
      ['Backlog', 'backlog'],
      ['BACKLOG', 'backlog'],
      ['  In Review ', 'in review']
    ])('matches %j and %j', (a, b) => {
      expect(sameName(a, b)).toBe(true)
      expect(sameName(b, a)).toBe(true)
    })

    it.each([
      ['Backlog', 'Blocked'],
      ['In Review', 'InReview'],
      ['', ''],
      ['  ', ''],
      [undefined, undefined],
      [null, null],
      [undefined, 'Backlog'],
      [null, 'Backlog'],
      [{}, 'Backlog'],
      [{}, {}],
      [1, '1']
    ])('does not match %j and %j', (a, b) => {
      expect(sameName(a, b)).toBe(false)
      expect(sameName(b, a)).toBe(false)
    })
  })

  describe('findByName', () => {
    const items = [
      null,
      {},
      { name: 'Backlog', id: 1 },
      { name: 'Done', id: 2 }
    ]

    it('finds an item whatever the case', () => {
      expect(findByName(items, ' done ')).toEqual({ name: 'Done', id: 2 })
    })

    it('returns undefined when nothing matches', () => {
      expect(findByName(items, 'Blocked')).toBeUndefined()
      expect(findByName(items, undefined)).toBeUndefined()
    })

    it('copes with a missing list', () => {
      expect(findByName(undefined, 'Done')).toBeUndefined()
      expect(findByName(null, 'Done')).toBeUndefined()
    })
  })

  describe('parseList', () => {
    it('splits on commas, trims and drops empty entries', () => {
      expect(parseList(' Blocked, Done ,, In review,')).toEqual([
        'Blocked',
        'Done',
        'In review'
      ])
    })

    it('returns an empty list for an empty or missing value', () => {
      expect(parseList('')).toEqual([])
      expect(parseList(undefined)).toEqual([])
    })
  })

  describe('parseCardFields', () => {
    it('parses field=option pairs', () => {
      expect(parseCardFields('Work type=Chore, Stream = Hub')).toEqual([
        { field: 'Work type', option: 'Chore' },
        { field: 'Stream', option: 'Hub' }
      ])
    })

    it('splits on the first "=" only', () => {
      expect(parseCardFields('Size=a=b')).toEqual([
        { field: 'Size', option: 'a=b' }
      ])
    })

    it('skips pairs with no "=", no field or no option', () => {
      expect(
        parseCardFields('Stream, =Hub, Work type=, Work type = Chore')
      ).toEqual([{ field: 'Work type', option: 'Chore' }])
    })

    it('returns an empty list for an empty or missing value', () => {
      expect(parseCardFields('')).toEqual([])
      expect(parseCardFields(undefined)).toEqual([])
    })
  })
})
