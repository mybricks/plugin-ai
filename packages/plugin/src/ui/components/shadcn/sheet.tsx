import * as React from "react"
import * as SheetPrimitive from "@radix-ui/react-dialog"
import { cva, type VariantProps } from "class-variance-authority"
import { X } from "lucide-react"

import { cn } from "packages/plugin/src/ui/lib/utils"

const Sheet = SheetPrimitive.Root

const SheetTrigger = SheetPrimitive.Trigger

const SheetClose = SheetPrimitive.Close

const SheetPortal = SheetPrimitive.Portal

const SheetOverlay = React.forwardRef<
  React.ElementRef<typeof SheetPrimitive.Overlay>,
  React.ComponentPropsWithoutRef<typeof SheetPrimitive.Overlay>
>(({ className, ...props }, ref) => (
  <SheetPrimitive.Overlay
    className={cn(
      "coding-plugin-fixed coding-plugin-inset-0 coding-plugin-z-50 coding-plugin-bg-black/80 coding-plugin- data-[state=open]:coding-plugin-animate-in data-[state=closed]:coding-plugin-animate-out data-[state=closed]:coding-plugin-fade-out-0 data-[state=open]:coding-plugin-fade-in-0",
      className
    )}
    {...props}
    ref={ref}
  />
))
SheetOverlay.displayName = SheetPrimitive.Overlay.displayName

const sheetVariants = cva(
  "coding-plugin-fixed coding-plugin-z-50 coding-plugin-gap-4 coding-plugin-bg-oklch(1 coding-plugin-0 coding-plugin-0) coding-plugin-p-6 coding-plugin-shadow-lg coding-plugin-transition coding-plugin-ease-in-out data-[state=closed]:coding-plugin-duration-300 data-[state=open]:coding-plugin-duration-500 data-[state=open]:coding-plugin-animate-in data-[state=closed]:coding-plugin-animate-out dark:coding-plugin-bg-oklch(0.145 coding-plugin-0 coding-plugin-0)",
  {
    variants: {
      side: {
        top: "coding-plugin-inset-x-0 coding-plugin-top-0 coding-plugin-border-b data-[state=closed]:coding-plugin-slide-out-to-top data-[state=open]:coding-plugin-slide-in-from-top",
        bottom:
          "coding-plugin-inset-x-0 coding-plugin-bottom-0 coding-plugin-border-t data-[state=closed]:coding-plugin-slide-out-to-bottom data-[state=open]:coding-plugin-slide-in-from-bottom",
        left: "coding-plugin-inset-y-0 coding-plugin-left-0 coding-plugin-h-full coding-plugin-w-3/4 coding-plugin-border-r data-[state=closed]:coding-plugin-slide-out-to-left data-[state=open]:coding-plugin-slide-in-from-left sm:coding-plugin-max-w-sm",
        right:
          "coding-plugin-inset-y-0 coding-plugin-right-0 coding-plugin-h-full coding-plugin-w-3/4 coding-plugin-border-l data-[state=closed]:coding-plugin-slide-out-to-right data-[state=open]:coding-plugin-slide-in-from-right sm:coding-plugin-max-w-sm",
      },
    },
    defaultVariants: {
      side: "right",
    },
  }
)

interface SheetContentProps
  extends React.ComponentPropsWithoutRef<typeof SheetPrimitive.Content>,
    VariantProps<typeof sheetVariants> {}

const SheetContent = React.forwardRef<
  React.ElementRef<typeof SheetPrimitive.Content>,
  SheetContentProps
>(({ side = "right", className, children, ...props }, ref) => (
  <SheetPortal>
    <SheetOverlay />
    <SheetPrimitive.Content
      ref={ref}
      className={cn(sheetVariants({ side }), className)}
      {...props}
    >
      <SheetPrimitive.Close className="coding-plugin-absolute coding-plugin-right-4 coding-plugin-top-4 coding-plugin-rounded-sm coding-plugin-opacity-70 coding-plugin-ring-offset-oklch(1 coding-plugin-0 coding-plugin-0) coding-plugin-transition-opacity hover:coding-plugin-opacity-100 focus:coding-plugin-outline-none focus:coding-plugin-ring-2 focus:coding-plugin-ring-oklch(0.708 coding-plugin-0 coding-plugin-0) focus:coding-plugin-ring-offset-2 disabled:coding-plugin-pointer-events-none data-[state=open]:coding-plugin-bg-oklch(0.97 coding-plugin-0 coding-plugin-0) dark:coding-plugin-ring-offset-oklch(0.145 coding-plugin-0 coding-plugin-0) dark:focus:coding-plugin-ring-oklch(0.556 coding-plugin-0 coding-plugin-0) dark:data-[state=open]:coding-plugin-bg-oklch(0.269 coding-plugin-0 coding-plugin-0)">
        <X className="coding-plugin-h-4 coding-plugin-w-4" />
        <span className="coding-plugin-sr-only">Close</span>
      </SheetPrimitive.Close>
      {children}
    </SheetPrimitive.Content>
  </SheetPortal>
))
SheetContent.displayName = SheetPrimitive.Content.displayName

const SheetHeader = ({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    className={cn(
      "coding-plugin-flex coding-plugin-flex-col coding-plugin-space-y-2 coding-plugin-text-center sm:coding-plugin-text-left",
      className
    )}
    {...props}
  />
)
SheetHeader.displayName = "SheetHeader"

const SheetFooter = ({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    className={cn(
      "coding-plugin-flex coding-plugin-flex-col-reverse sm:coding-plugin-flex-row sm:coding-plugin-justify-end sm:coding-plugin-space-x-2",
      className
    )}
    {...props}
  />
)
SheetFooter.displayName = "SheetFooter"

const SheetTitle = React.forwardRef<
  React.ElementRef<typeof SheetPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof SheetPrimitive.Title>
>(({ className, ...props }, ref) => (
  <SheetPrimitive.Title
    ref={ref}
    className={cn("coding-plugin-text-lg coding-plugin-font-semibold coding-plugin-text-oklch(0.145 coding-plugin-0 coding-plugin-0) dark:coding-plugin-text-oklch(0.985 coding-plugin-0 coding-plugin-0)", className)}
    {...props}
  />
))
SheetTitle.displayName = SheetPrimitive.Title.displayName

const SheetDescription = React.forwardRef<
  React.ElementRef<typeof SheetPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof SheetPrimitive.Description>
>(({ className, ...props }, ref) => (
  <SheetPrimitive.Description
    ref={ref}
    className={cn("coding-plugin-text-sm coding-plugin-text-oklch(0.556 coding-plugin-0 coding-plugin-0) dark:coding-plugin-text-oklch(0.708 coding-plugin-0 coding-plugin-0)", className)}
    {...props}
  />
))
SheetDescription.displayName = SheetPrimitive.Description.displayName

export {
  Sheet,
  SheetPortal,
  SheetOverlay,
  SheetTrigger,
  SheetClose,
  SheetContent,
  SheetHeader,
  SheetFooter,
  SheetTitle,
  SheetDescription,
}
