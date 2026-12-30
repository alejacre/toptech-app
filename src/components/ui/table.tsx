import * as React from 'react';

import { cn } from '@/lib/utils';

function Table({
  className,
  ref,
  ...props
}: React.HTMLAttributes<HTMLTableElement> & { ref?: React.Ref<HTMLTableElement> }) {
  return (
    <div className="relative w-full overflow-auto">
      <table ref={ref} className={cn('w-full caption-bottom text-sm', className)} {...props} />
    </div>
  );
}

function TableHeader({
  className,
  ref,
  ...props
}: React.HTMLAttributes<HTMLTableSectionElement> & { ref?: React.Ref<HTMLTableSectionElement> }) {
  // One header look for every table: no band, a hairline below, and no hover.
  return <thead ref={ref} className={cn('[&_tr]:border-b [&_tr]:hover:bg-transparent', className)} {...props} />;
}

function TableBody({
  className,
  ref,
  ...props
}: React.HTMLAttributes<HTMLTableSectionElement> & { ref?: React.Ref<HTMLTableSectionElement> }) {
  return <tbody ref={ref} className={cn('[&_tr:last-child]:border-0', className)} {...props} />;
}

/** Totals: a rule above them sets them apart, so their numbers need no bold. */
function TableFooter({
  className,
  ref,
  ...props
}: React.HTMLAttributes<HTMLTableSectionElement> & { ref?: React.Ref<HTMLTableSectionElement> }) {
  return (
    <tfoot
      ref={ref}
      className={cn('border-t border-border text-foreground [&_tr]:border-0 [&_tr]:hover:bg-transparent', className)}
      {...props}
    />
  );
}

/** Clicks on these stay with the control: they never open the row. */
const ROW_CONTROLS = 'a, button, input, select, textarea, label, summary, [role="checkbox"], [role="combobox"]';

type TableRowProps = React.HTMLAttributes<HTMLTableRowElement> & {
  ref?: React.Ref<HTMLTableRowElement>;
  /**
   * Opens the row's details from a click anywhere on it, except on a control
   * inside it or while text is being selected. Mouse only: the row must also
   * hold a focusable control (a details button or a link in the first cell)
   * that opens the same details from the keyboard.
   */
  onOpen?: () => void;
};

function TableRow({ className, ref, onOpen, onClick, ...props }: TableRowProps) {
  const handleClick = (event: React.MouseEvent<HTMLTableRowElement>) => {
    onClick?.(event);
    if (!onOpen || event.defaultPrevented) return;
    const control = (event.target as Element).closest(ROW_CONTROLS);
    if (control && event.currentTarget.contains(control)) return;
    if (window.getSelection()?.toString()) return;
    onOpen();
  };
  return (
    <tr
      ref={ref}
      onClick={onOpen || onClick ? handleClick : undefined}
      className={cn(
        'border-b transition-colors hover:bg-muted/40 data-[state=selected]:bg-muted',
        onOpen && 'cursor-pointer',
        className,
      )}
      {...props}
    />
  );
}

function TableHead({
  className,
  ref,
  ...props
}: React.ThHTMLAttributes<HTMLTableCellElement> & { ref?: React.Ref<HTMLTableCellElement> }) {
  return (
    <th
      ref={ref}
      className={cn(
        'h-10 px-3 text-left align-middle text-xs font-normal text-muted-foreground [&:has([role=checkbox])]:pr-0 [&>[role=checkbox]]:translate-y-[2px]',
        className,
      )}
      {...props}
    />
  );
}

/** At least 52px tall, so single-line and two-line rows share one rhythm. */
function TableCell({
  className,
  ref,
  ...props
}: React.TdHTMLAttributes<HTMLTableCellElement> & { ref?: React.Ref<HTMLTableCellElement> }) {
  return (
    <td
      ref={ref}
      className={cn(
        'h-13 px-3 py-2.5 align-middle [&:has([role=checkbox])]:pr-0 [&>[role=checkbox]]:translate-y-[2px]',
        className,
      )}
      {...props}
    />
  );
}

export { Table, TableHeader, TableBody, TableFooter, TableHead, TableRow, TableCell };
