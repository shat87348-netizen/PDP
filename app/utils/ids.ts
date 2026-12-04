/**
 * How a task ID is shown. The backend's task IDs are long UUIDs (`d34156c1-9178-437c-843c-10af9796c2ec`), far too wide for a
 * block, so anything longer than 12 characters is shown as its first 8. Short IDs (`A-1`, `T0001`) are shown as they are. The
 * full ID is still what the app and the backend use everywhere else.
 */
export const shortId = (id: string): string => id.length > 12 ? id.slice(0, 8) : id
