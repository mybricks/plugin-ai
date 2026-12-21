import * as React from "react"

import { cn } from "packages/plugin/src/ui/lib/utils"

const Card = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    className={cn(
      "coding-plugin-rounded-xl coding-plugin-border coding-plugin-border-oklch(0.922 coding-plugin-0 coding-plugin-0) coding-plugin-bg-oklch(1 coding-plugin-0 coding-plugin-0) coding-plugin-text-oklch(0.145 coding-plugin-0 coding-plugin-0) coding-plugin-shadow dark:coding-plugin-border-oklch(1 coding-plugin-0 coding-plugin-0 coding-plugin- coding-plugin-10%) dark:coding-plugin-bg-oklch(0.205 coding-plugin-0 coding-plugin-0) dark:coding-plugin-text-oklch(0.985 coding-plugin-0 coding-plugin-0)",
      className
    )}
    {...props}
  />
))
Card.displayName = "Card"

const CardHeader = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    className={cn("coding-plugin-flex coding-plugin-flex-col coding-plugin-space-y-1.5 coding-plugin-p-6", className)}
    {...props}
  />
))
CardHeader.displayName = "CardHeader"

const CardTitle = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    className={cn("coding-plugin-font-semibold coding-plugin-leading-none coding-plugin-tracking-tight", className)}
    {...props}
  />
))
CardTitle.displayName = "CardTitle"

const CardDescription = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    className={cn("coding-plugin-text-sm coding-plugin-text-oklch(0.556 coding-plugin-0 coding-plugin-0) dark:coding-plugin-text-oklch(0.708 coding-plugin-0 coding-plugin-0)", className)}
    {...props}
  />
))
CardDescription.displayName = "CardDescription"

const CardContent = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div ref={ref} className={cn("coding-plugin-p-6 coding-plugin-pt-0", className)} {...props} />
))
CardContent.displayName = "CardContent"

const CardFooter = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    className={cn("coding-plugin-flex coding-plugin-items-center coding-plugin-p-6 coding-plugin-pt-0", className)}
    {...props}
  />
))
CardFooter.displayName = "CardFooter"

export { Card, CardHeader, CardFooter, CardTitle, CardDescription, CardContent }
