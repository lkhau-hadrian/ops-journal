// The blueprint look's shared SVG defs (gh#272, @v2/lib/blueprint): the small solid arrowhead and the 45°
// hatch for estimates. One <BpDefs id> per <svg>, with an id unique on the page (React's useId, passed
// through bpId); bpRefs gives the url()s to point at them. No hooks, so server and client both draw it.

/** An id usable inside url(#…): useId's punctuation stripped. */
export const bpId = (raw: string) => `bp${raw.replace(/[^A-Za-z0-9_-]/g, "")}`;

/** What a wire's marker-end and an estimate's fill point at. */
export const bpRefs = (id: string) => ({ arrow: `url(#${id}-a)`, hatch: `url(#${id}-h)` });

export function BpDefs({ id, size = 7 }: { id: string; size?: number }) {
  return (
    <defs>
      <marker id={`${id}-a`} viewBox="0 0 8 8" refX="7" refY="4" markerWidth={size} markerHeight={size} orient="auto-start-reverse"><path d="M0,0 L8,4 L0,8 z" className="bp-head" /></marker>
      <pattern id={`${id}-h`} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="6" className="bp-hatch" /></pattern>
    </defs>
  );
}
