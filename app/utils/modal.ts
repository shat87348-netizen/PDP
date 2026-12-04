/**
 * For a dialog that deliberately has no description line: Reka UI warns in development when a dialog has neither a description
 * nor an explicit "aria-describedby", so say there is none on purpose (`<UModal :content="NO_DESCRIPTION">`). Typed loosely
 * because Nuxt UI's prop type does not list this attribute although it passes it on.
 */
export const NO_DESCRIPTION = { 'aria-describedby': undefined } as unknown as Record<string, never>
