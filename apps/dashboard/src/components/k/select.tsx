import { IconCheck, IconChevronDown } from "@tabler/icons-react"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectItemText,
  SelectTrigger,
  SelectValue,
} from "@ui-sdk/react/select"
import { cn } from "@workspace/ui/lib/utils"
import { useId } from "react"

import { KField, fieldControl } from "./input"
import type { KFieldSize } from "./input"
import { kFocus } from "./styles"

const TRIGGER_SIZE = {
  xs: "h-8 px-2",
  sm: "h-9 px-3",
  md: "h-10 px-3",
} as const satisfies Record<KFieldSize | "xs", string>

export type KSelectOption<TValue extends string> = {
  value: TValue
  label: string
}

export type KSelectProps<TValue extends string> = {
  label: string
  hideLabel?: boolean
  options: ReadonlyArray<KSelectOption<TValue>>
  value?: TValue
  defaultValue?: TValue
  onValueChange?: (value: TValue) => void
  placeholder?: string
  hint?: string
  error?: string
  disabled?: boolean
  /** sm 36 · md 40; `xs` 32 is for sentence layouts. */
  size?: KFieldSize | "xs"
  className?: string
  triggerClassName?: string
}

export function KSelect<TValue extends string>({
  label,
  hideLabel,
  options,
  value,
  defaultValue,
  onValueChange,
  placeholder = "Select…",
  hint,
  error,
  disabled,
  size = "sm",
  className,
  triggerClassName,
}: KSelectProps<TValue>) {
  const id = useId()
  return (
    <KField
      id={id}
      label={label}
      hideLabel={hideLabel}
      hint={hint}
      error={error}
      className={className}
    >
      <Select
        items={[...options]}
        value={value}
        defaultValue={defaultValue}
        placeholder={placeholder}
        disabled={disabled}
        onValueChange={(v) => {
          const picked = options.find((o) => o.value === v)
          if (picked) onValueChange?.(picked.value)
        }}
      >
        <SelectTrigger
          id={id}
          aria-invalid={error ? true : undefined}
          aria-describedby={error || hint ? `${id}-hint` : undefined}
          className={cn(
            fieldControl,
            kFocus,
            TRIGGER_SIZE[size],
            "flex min-w-0 items-center gap-2 py-0 whitespace-nowrap select-none disabled:cursor-not-allowed data-placeholder:text-muted-foreground dark:hover:bg-input/50",
            triggerClassName
          )}
        >
          <SelectValue className="min-w-0 flex-1 truncate" />
          <IconChevronDown
            aria-hidden
            stroke={1.75}
            className="size-4 shrink-0 text-muted-foreground"
          />
        </SelectTrigger>
        <SelectContent
          sideOffset={4}
          align="center"
          className="w-(--anchor-width) min-w-36 rounded-sm border-border bg-popover p-1 text-[13px] leading-[22px] text-popover-foreground shadow-popover"
        >
          {options.map((o) => (
            <SelectItem
              key={o.value}
              value={o.value}
              className="data-highlighted:bg-selected relative gap-1.5 rounded-xs py-1 pr-8 pl-1.5 whitespace-nowrap"
            >
              <SelectItemText>{o.label}</SelectItemText>
              <SelectItemIndicator className="absolute right-2 flex size-4 items-center justify-center">
                <IconCheck aria-hidden />
              </SelectItemIndicator>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </KField>
  )
}
