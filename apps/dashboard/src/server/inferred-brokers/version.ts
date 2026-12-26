// The version of the inferred broker's rule (domain/inferred-broker.ts). Free
// of server imports, so the e2e seed writes the same one a run would.

// Raised whenever the rule changes what it answers: the runs then match every
// ownership change again, newest days first.
//
// Decision: a broker is inferred only when one alone fits the filing
// (apps/dashboard/docs/adr/0200-a-broker-is-inferred-only-when-one-alone-fits-the-filing.md)
export const INFERRED_BROKER_VERSION = 3
