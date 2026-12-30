import { Schema } from "effect"

// The session ended: a GET answered 401, or the viewer socket closed with
// 4401. The page sends the visitor to sign in. In a file of its own, so a page
// that only asks for recorded days doesn't load the viewer socket.
export class SignInRequired extends Schema.TaggedError<SignInRequired>()(
  "SignInRequired",
  {}
) {}
