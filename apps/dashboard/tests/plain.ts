// `value` with its branded strings as plain ones, so a test can compare it
// with literals.
type Plain<A> = A extends string
  ? string
  : A extends object
    ? { [Key in keyof A]: Plain<A[Key]> }
    : A

export const plain = <A>(value: A) => value as Plain<A>
