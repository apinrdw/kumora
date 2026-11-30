import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@ui-sdk/react/field"
import {
  PasswordInput,
  PasswordInputControl,
  PasswordInputToggle,
} from "@ui-sdk/react/password-input"

// A masked field with a Show button. `showLabel` must not hold the field's
// whole label, or looking the field up by its label finds both.
export function SecretField({
  id,
  label,
  showLabel,
  value,
  onValueChange,
  error,
  hint,
  inputMode,
}: {
  id: string
  label: string
  showLabel: string
  value: string
  onValueChange: (value: string) => void
  error?: string
  hint?: string
  inputMode?: "numeric"
}) {
  return (
    <Field invalid={error ? true : undefined}>
      <FieldLabel>{label}</FieldLabel>
      <PasswordInput
        value={value}
        autoComplete="off"
        onValueChange={(next) => onValueChange(next)}
      >
        <PasswordInputControl id={id} inputMode={inputMode} />
        <PasswordInputToggle aria-label={showLabel} />
      </PasswordInput>
      {hint && <FieldDescription>{hint}</FieldDescription>}
      {error && <FieldError match>{error}</FieldError>}
    </Field>
  )
}
