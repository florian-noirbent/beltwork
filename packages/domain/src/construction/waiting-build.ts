/** A construction or an upgrade that is paid for and starts when the jobs before it are done. */
export interface WaitingBuild {
  readonly id: string
  /** A building that does not exist yet when the job is its construction. */
  readonly buildingId: string
  readonly buildingType: string
  readonly slotIndex: number
  /** The level the job reaches: 1 for a construction. */
  readonly level: number
}
