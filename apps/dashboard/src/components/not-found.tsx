import { Link } from "@tanstack/react-router"

export function NotFound() {
  return (
    <div className="flex flex-col gap-2 pt-16">
      <h1 className="text-2xl font-bold">Page not found</h1>
      <p className="text-muted-foreground">
        Check the address, or{" "}
        <Link to="/" className="text-primary">
          go to the home page
        </Link>
        .
      </p>
    </div>
  )
}
