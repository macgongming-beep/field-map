/** A combined assignment view carries the server event IDs it represents. */
export function sharedAssignmentSourceIds(event: { id: number; assignmentTogetherIds?: number[] }) {
  return new Set(event.assignmentTogetherIds?.length ? event.assignmentTogetherIds : [event.id])
}
