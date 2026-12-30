'use client';

import { useId, useState } from 'react';
import { useTranslations } from 'next-intl';
import { ArrowDown, ArrowUp, PenLine, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';

interface BaseFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  maxLength: number;
  placeholder?: string;
  type?: string;
  className?: string;
  /** Document path of the field, so the review can focus it. */
  dataPath?: string;
}

export function TextField({
  label,
  value,
  onChange,
  maxLength,
  placeholder,
  type,
  className,
  dataPath,
}: BaseFieldProps) {
  const id = useId();
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1.5 block text-sm text-foreground">
        {label}
      </label>
      <Input
        id={id}
        type={type}
        variant="ghost"
        data-path={dataPath}
        value={value}
        maxLength={maxLength}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
        className="py-2 text-sm"
      />
    </div>
  );
}

export function LongTextField({ label, value, onChange, maxLength, placeholder, className, dataPath }: BaseFieldProps) {
  const id = useId();
  const t = useTranslations('tools.resumeBuilder.editor');
  return (
    <div className={className}>
      <div className="mb-1.5 flex items-baseline justify-between gap-2">
        <label htmlFor={id} className="text-sm text-foreground">
          {label}
        </label>
        {value.length > maxLength * 0.9 && (
          <span className="text-xs tabular-nums text-warning">
            {t('charCount', { count: value.length, max: maxLength })}
          </span>
        )}
      </div>
      <Textarea
        id={id}
        variant="ghost"
        data-path={dataPath}
        value={value}
        maxLength={maxLength}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
        className="text-sm"
      />
    </div>
  );
}

interface ListControlsProps {
  index: number;
  count: number;
  onMove: (from: number, to: number) => void;
  onRemove: (index: number) => void;
  itemLabel: string;
}

/** Up / down / remove for one list item; buttons rather than drag so it works with a keyboard. */
export function ListControls({ index, count, onMove, onRemove, itemLabel }: ListControlsProps) {
  const t = useTranslations('tools.resumeBuilder.editor');
  return (
    <div className="flex shrink-0 items-center gap-0.5">
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"

        disabled={index === 0}
        aria-label={`${t('moveUp')}: ${itemLabel}`}
        onClick={() => onMove(index, index - 1)}
      >
        <ArrowUp className="size-4" />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"

        disabled={index === count - 1}
        aria-label={`${t('moveDown')}: ${itemLabel}`}
        onClick={() => onMove(index, index + 1)}
      >
        <ArrowDown className="size-4" />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className="text-muted-foreground hover:text-destructive"
        aria-label={`${t('remove')}: ${itemLabel}`}
        onClick={() => onRemove(index)}
      >
        <Trash2 className="size-4" />
      </Button>
    </div>
  );
}

/** Small "improve with AI" trigger placed next to a text; hidden when the feature has no assist for it. */
function ImproveButton({ onClick, disabled, label }: { onClick: () => void; disabled?: boolean; label: string }) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      className="text-accent-link hover:bg-accent/10"
      disabled={disabled}
      aria-label={label}
      title={label}
      onClick={onClick}
    >
      <PenLine className="size-4" />
    </Button>
  );
}

/** The AI button of a row when the row offers several rewrites (improve, make measurable, shorten). */
function AssistMenu({
  actions,
  disabled,
  label,
  onSelect,
}: {
  actions: Array<{ id: string; label: string }>;
  disabled?: boolean;
  label: string;
  onSelect: (action: string) => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild disabled={disabled}>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="text-accent-link hover:bg-accent/10"
          aria-label={label}
          title={label}
        >
          <PenLine className="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {actions.map((action) => (
          <DropdownMenuItem key={action.id} onSelect={() => onSelect(action.id)}>
            {action.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

interface StringListEditorProps {
  items: string[];
  onChangeItem: (index: number, value: string) => void;
  onAdd: () => void;
  onMove: (from: number, to: number) => void;
  onRemove: (index: number) => void;
  itemLabel: string;
  placeholder?: string;
  maxLength: number;
  maxItems: number;
  addLabel: string;
  multiline?: boolean;
  /** When set, each non-empty row gets an AI button; with several actions it opens a menu. */
  onAssist?: (index: number, action?: string) => void;
  assistActions?: Array<{ id: string; label: string }>;
  assistDisabled?: boolean;
  /** Document path of the list (`experiences.0.bullets`): each row gets `<prefix>.<index>`. */
  dataPathPrefix?: string;
}

let listKeySeq = 0;
const mintListKey = () => `item-${listKeySeq++}`;

function resizeKeys(keys: string[], length: number): string[] {
  if (keys.length === length) return keys;
  if (keys.length > length) return keys.slice(0, length);
  return [...keys, ...Array.from({ length: length - keys.length }, mintListKey)];
}

/**
 * Stable React keys for a list of plain strings that can be reordered or
 * removed. With `key={index}` a move or delete re-binds the DOM node (and its
 * focus, caret and IME state) to a different item. Keys follow the item across
 * moves/removes; when the list length changes outside those two operations
 * (add, or an import replacing the whole list) the key list is resized during
 * render via React's derived-state adjustment, so no ref is mutated in render.
 */
function useStableListKeys(length: number) {
  const [keys, setKeys] = useState<string[]>(() => resizeKeys([], length));
  const synced = resizeKeys(keys, length);
  if (synced !== keys) setKeys(synced);

  return {
    at: (index: number) => synced[index] ?? `item-fallback-${index}`,
    move: (from: number, to: number) =>
      setKeys((prev) => {
        if (to < 0 || to >= prev.length || from === to) return prev;
        const next = [...prev];
        const [key] = next.splice(from, 1);
        next.splice(to, 0, key);
        return next;
      }),
    remove: (index: number) => setKeys((prev) => prev.filter((_, i) => i !== index)),
  };
}

export function StringListEditor({
  items,
  onChangeItem,
  onAdd,
  onMove,
  onRemove,
  itemLabel,
  placeholder,
  maxLength,
  maxItems,
  addLabel,
  multiline = false,
  onAssist,
  assistActions,
  assistDisabled,
  dataPathPrefix,
}: StringListEditorProps) {
  const tAssist = useTranslations('tools.resumeBuilder.assist');
  const keys = useStableListKeys(items.length);

  return (
    <div className="space-y-2">
      <ul className="space-y-2">
        {items.map((item, index) => (
          // A long text keeps its full width on a phone, with its controls on the row below.
          <li
            key={keys.at(index)}
            className={cn('flex items-start gap-2', multiline && 'max-sm:flex-col max-sm:items-stretch max-sm:gap-1')}
          >
            <div className="flex-1">
              {multiline ? (
                <Textarea
                  variant="ghost"
                  value={item}
                  maxLength={maxLength}
                  placeholder={placeholder}
                  aria-label={`${itemLabel} ${index + 1}`}
                  data-path={dataPathPrefix ? `${dataPathPrefix}.${index}` : undefined}
                  onChange={(event) => onChangeItem(index, event.target.value)}
                  className="min-h-[3.25rem] py-2 text-sm"
                  rows={2}
                />
              ) : (
                <Input
                  variant="ghost"
                  value={item}
                  maxLength={maxLength}
                  placeholder={placeholder}
                  aria-label={`${itemLabel} ${index + 1}`}
                  data-path={dataPathPrefix ? `${dataPathPrefix}.${index}` : undefined}
                  onChange={(event) => onChangeItem(index, event.target.value)}
                  className="py-2 text-sm"
                />
              )}
            </div>
            <div className="flex shrink-0 items-center gap-2 self-end sm:self-auto">
              {onAssist &&
                item.trim() &&
                (assistActions && assistActions.length > 1 ? (
                  <AssistMenu
                    actions={assistActions}
                    disabled={assistDisabled}
                    label={`${tAssist('improve')}: ${itemLabel} ${index + 1}`}
                    onSelect={(action) => onAssist(index, action)}
                  />
                ) : (
                  <ImproveButton
                    onClick={() => onAssist(index, assistActions?.[0]?.id)}
                    disabled={assistDisabled}
                    label={`${tAssist('improve')}: ${itemLabel} ${index + 1}`}
                  />
                ))}
              <ListControls
                index={index}
                count={items.length}
                onMove={(from, to) => {
                  keys.move(from, to);
                  onMove(from, to);
                }}
                onRemove={(i) => {
                  keys.remove(i);
                  onRemove(i);
                }}
                itemLabel={`${itemLabel} ${index + 1}`}
              />
            </div>
          </li>
        ))}
      </ul>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={onAdd}
        disabled={items.length >= maxItems}
        className="gap-1.5"
      >
        <Plus className="size-4" />
        {addLabel}
      </Button>
    </div>
  );
}
