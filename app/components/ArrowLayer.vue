<script setup lang="ts">
import { draftPath, routeArrow, type ArrowEdge, type Rect } from '~/utils/arrows'

/**
 * Draws arrows between elements of its parent. Elements are found by `data-card="<key>"`. Place it inside a
 * `position: relative` wrapper that holds the scrollers; mark each scroller with `data-arrow-clip` (and
 * `data-arrow-clip-inset-left="<px>"` when a sticky column covers its left edge) so that elements scrolled out of view
 * lose their arrows. Arrows follow scrolling, resizing and dragging of the elements.
 */
const props = defineProps<{
  edges: ArrowEdge[]
  /** Arrows of this task are highlighted. */
  highlight?: string | null
  /** Clicking/Enter on an arrow emits `select`. Arrows are not interactive otherwise, so cards stay clickable. */
  interactive?: boolean
  /** A link being dragged: from this element key to the pointer (client coordinates). */
  draft?: { from: string, x: number, y: number } | null
}>()
const emit = defineEmits<{ select: [edge: ArrowEdge] }>()

interface Drawn { edge: ArrowEdge, d: string, mid?: { x: number, y: number } }
const root = ref<SVGSVGElement | null>(null)
const drawn = ref<Drawn[]>([])
const draftD = ref<string | null>(null)
const hovered = ref<string | null>(null)
const markerId = `arrow-${useId()}`

let frame = 0
const schedule = () => {
  if (frame) return
  frame = requestAnimationFrame(() => { frame = 0; compute() })
}

function rectOf(parent: HTMLElement, key: string, origin: DOMRect): Rect | null {
  const el = parent.querySelector<HTMLElement>(`[data-card="${CSS.escape(key)}"]`)
  if (!el) return null
  const r = el.getBoundingClientRect()
  let box = { left: r.left, top: r.top, right: r.right, bottom: r.bottom }
  const scroller = el.closest<HTMLElement>('[data-arrow-clip]')
  const clip = scroller?.getBoundingClientRect()
  if (clip && scroller) {
    // A sticky label column on the left covers part of the scroller: elements under it count as out of view.
    const inset = Number(scroller.dataset.arrowClipInsetLeft ?? 0)
    box = { left: Math.max(box.left, clip.left + inset), top: Math.max(box.top, clip.top), right: Math.min(box.right, clip.right), bottom: Math.min(box.bottom, clip.bottom) }
    if (box.right - box.left < 24 || box.bottom - box.top < 12) return null // (mostly) scrolled out of view
  }
  return { left: box.left - origin.left, top: box.top - origin.top, right: box.right - origin.left, bottom: box.bottom - origin.top }
}

/** The visible edge of the view around a card: a zero-width box at the left (inset-aware) or right edge, level with the card. */
function edgeOf(parent: HTMLElement, key: string, side: 'in' | 'out', card: Rect, origin: DOMRect): Rect {
  const scroller = parent.querySelector<HTMLElement>(`[data-card="${CSS.escape(key)}"]`)?.closest<HTMLElement>('[data-arrow-clip]')
  const clip = scroller?.getBoundingClientRect()
  const inset = Number(scroller?.dataset.arrowClipInsetLeft ?? 0)
  const x = clip ? (side === 'in' ? clip.left + inset : clip.right) - origin.left : side === 'in' ? 0 : origin.width
  return { left: x, right: x, top: card.top, bottom: card.bottom }
}

const STUB_MIN = 16

function compute() {
  const parent = root.value?.parentElement
  if (!parent) return
  const origin = parent.getBoundingClientRect()
  const out: Drawn[] = []
  for (const edge of props.edges) {
    const a = edge.open === 'in' ? null : rectOf(parent, edge.from, origin)
    const b = edge.open === 'out' ? null : rectOf(parent, edge.to, origin)
    // An open end needs room between the card and the edge of the view; a card that already touches it needs no stub.
    if (edge.open === 'in' && b) {
      const e = edgeOf(parent, edge.to, 'in', b, origin)
      if (b.left - e.left >= STUB_MIN) out.push({ edge, d: routeArrow(e, b).d })
    } else if (edge.open === 'out' && a) {
      const e = edgeOf(parent, edge.from, 'out', a, origin)
      if (e.left - a.right >= STUB_MIN) out.push({ edge, d: routeArrow(a, e).d })
    }
    else if (!edge.open && a && b) {
      // The dotted line that joins the daily blocks of one task runs along the top edge of the blocks, with no arrowhead.
      if (edge.dashed) out.push({ edge, d: `M ${Math.round(a.right)} ${Math.round(a.top)} L ${Math.round(b.left)} ${Math.round(b.top)}` })
      else { const r = routeArrow(a, b); out.push({ edge, d: r.d, mid: r.mid }) }
    }
  }
  drawn.value = out
  const d = props.draft && rectOf(parent, props.draft.from, origin)
  draftD.value = d && props.draft ? draftPath(d, { x: props.draft.x - origin.left, y: props.draft.y - origin.top }) : null
}

onMounted(() => {
  const parent = root.value?.parentElement
  if (!parent) return
  parent.addEventListener('scroll', schedule, true) // scroll events do not bubble; capture catches nested scrollers
  const resize = new ResizeObserver(schedule)
  resize.observe(parent)
  const mutations = new MutationObserver(schedule)
  mutations.observe(parent, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'class'] })
  window.addEventListener('resize', schedule)
  onBeforeUnmount(() => {
    parent.removeEventListener('scroll', schedule, true)
    resize.disconnect()
    mutations.disconnect()
    window.removeEventListener('resize', schedule)
    if (frame) cancelAnimationFrame(frame)
  })
  schedule()
})
watch(() => [props.edges, props.draft], schedule, { deep: true })

const { t } = useLocale()
const label = (e: ArrowEdge) => e.predecessor ? t('Prerequisite {from} to {to}', { from: e.predecessor, to: e.task }) : t('{id} continues', { id: e.task })
const active = (e: ArrowEdge) => hovered.value === e.key || (!!props.highlight && (e.task === props.highlight || e.predecessor === props.highlight))
</script>

<template>
  <svg ref="root" class="pointer-events-none absolute inset-0 z-20 size-full overflow-visible" :aria-label="t('Dependencies')" data-testid="arrow-layer">
    <defs>
      <marker :id="markerId" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
        <path d="M 0 0 L 10 5 L 0 10 z" fill="context-stroke" />
      </marker>
    </defs>
    <g v-for="a in drawn" :key="a.edge.key" :data-edge="a.edge.key" :data-dashed="a.edge.dashed ? 'true' : 'false'">
      <path
        :d="a.d" fill="none" stroke-linecap="round"
        :stroke="a.edge.dashed ? 'var(--ui-border-accented)' : active(a.edge) ? 'var(--ui-primary)' : 'var(--ui-text-dimmed)'"
        :stroke-width="a.edge.dashed ? 1 : active(a.edge) ? 2.25 : 1.5"
        :stroke-dasharray="a.edge.dashed ? '3 3' : undefined"
        :marker-end="a.edge.dashed ? undefined : `url(#${markerId})`"
      />
      <path
        v-if="interactive && !a.edge.dashed"
        :d="a.d" fill="none" stroke="transparent" stroke-width="14" style="pointer-events: stroke; cursor: pointer"
        role="button" tabindex="0" :aria-label="t('{label}. Press Enter to change or remove.', { label: label(a.edge) })"
        @pointerenter="hovered = a.edge.key" @pointerleave="hovered = null" @focus="hovered = a.edge.key" @blur="hovered = null"
        @click.stop="emit('select', a.edge)"
        @keydown.enter.prevent="emit('select', a.edge)" @keydown.space.prevent="emit('select', a.edge)"
      />
      <text
        v-if="a.edge.label && a.mid" :x="a.mid.x" :y="a.mid.y - 5" text-anchor="middle" font-size="10"
        :fill="active(a.edge) ? 'var(--ui-primary)' : 'var(--ui-text-muted)'" stroke="var(--ui-bg)" stroke-width="3" paint-order="stroke"
        :style="interactive ? 'pointer-events: all; cursor: pointer' : undefined" data-testid="edge-label"
        @click.stop="interactive && emit('select', a.edge)"
      >{{ a.edge.label }}</text>
    </g>
    <path v-if="draftD" :d="draftD" fill="none" stroke="var(--ui-primary)" stroke-width="2" stroke-dasharray="3 3" :marker-end="`url(#${markerId})`" />
  </svg>
</template>
