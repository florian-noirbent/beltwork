import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { summarizeObjectives } from '../../features/objectives/objectivesModel'
import { buildObjectivesResponse } from '../../test/fixtures/objectiveResponses'
import { FirstSessionObjectivesView } from './FirstSessionObjectives'

function renderWithDone(doneIds: readonly string[]) {
  render(
    <FirstSessionObjectivesView
      summary={summarizeObjectives(buildObjectivesResponse(doneIds).objectives)}
    />,
  )
  return screen.getByRole('region', { name: 'First session' })
}

describe('FirstSessionObjectivesView', () => {
  it('lists every objective, marks the done ones and shows the hint of the next one only', () => {
    const section = renderWithDone(['send_rig'])

    expect(within(section).getByText('First session: 1 of 3 done')).toBeInTheDocument()
    const items = within(section).getAllByRole('listitem')
    expect(items.map((item) => item.textContent)).toEqual([
      '[x] Send a mining rig (done)',
      '[ ] Build RadiatorsSelect an empty slot and build Radiators.',
      '[ ] Sell goods at a hub',
    ])
    expect(items[1]).toHaveAttribute('aria-current', 'step')
    expect(within(section).queryByText('Open the Market and sell.')).not.toBeInTheDocument()
  })

  it('says so once every objective is done', () => {
    const section = renderWithDone(['send_rig', 'build_radiators', 'first_sale'])

    expect(within(section).getByText('First session: 3 of 3 done')).toBeInTheDocument()
    expect(
      within(section).getByText('Every objective is done. Keep upgrading the station.'),
    ).toBeInTheDocument()
    expect(
      within(section)
        .getAllByRole('listitem')
        .some((item) => item.hasAttribute('aria-current')),
    ).toBe(false)
  })

  it('folds away and opens again', async () => {
    const section = renderWithDone([])
    const details = section.querySelector('details')
    const summary = within(section).getByText('First session: 0 of 3 done')

    expect(details).toHaveAttribute('open')
    fireEvent.click(summary)
    await waitFor(() => expect(details).not.toHaveAttribute('open'))
    fireEvent.click(summary)
    await waitFor(() => expect(details).toHaveAttribute('open'))
  })
})
