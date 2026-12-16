// A meter's name, range and reading as a screen reader gets them, and
// whether ui-sdk's Meter drew it.
export const meterIn = (host: ParentNode, name: string) => {
  const meter = host.querySelector<HTMLElement>(
    `[role="meter"][aria-label="${name}"]`
  )
  return (
    meter && {
      slot: meter.dataset["slot"],
      range: [
        meter.getAttribute("aria-valuemin"),
        meter.getAttribute("aria-valuemax"),
      ],
      now: meter.getAttribute("aria-valuenow"),
      text: meter.getAttribute("aria-valuetext"),
    }
  )
}
