import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { currentGuide } from '../../features/objectives/objectivesModel'
import { buildObjectivesResponse, FIRST_SESSION_IDS } from '../../test/fixtures/objectiveResponses'
import { StationGuideView } from './StationGuide'

function renderWithDone(doneIds: readonly string[], title = 'First session') {
  const guide = currentGuide(buildObjectivesResponse(doneIds))
  if (guide === null) {
    throw new Error('no guide is left to show')
  }
  render(<StationGuideView guide={guide} />)
  return screen.getByRole('region', { name: title })
}

describe('StationGuideView', () => {
  it('lists every objective, marks the done ones and shows the hint of the next one only', () => {
    const section = renderWithDone(['send_rig'])

    expect(within(section).getByText('First session: 1 of 3 done')).toBeInTheDocument()
    const items = within(section).getAllByRole('listitem')
    expect(items.map((item) => item.textContent)).toEqual([
      'Send a mining rig (done)',
      'Build RadiatorsSelect an empty slot and build Radiators.',
      'Sell goods at a hub',
    ])
    expect(items[1]).toHaveAttribute('aria-current', 'step')
    expect(within(section).queryByText('Open the Market and sell.')).not.toBeInTheDocument()
  })

  it('lists the steps to the contracts once the first session is done', () => {
    const section = renderWithDone([...FIRST_SESSION_IDS, 'build_assembler'], 'Unlock contracts')

    expect(within(section).getByText('Unlock contracts: 1 of 2 done')).toBeInTheDocument()
    expect(
      within(section)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual([
      'Build an Assembler (done)',
      'Upgrade the Trade Dock to level 5Select the Trade Dock and upgrade it.',
    ])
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
