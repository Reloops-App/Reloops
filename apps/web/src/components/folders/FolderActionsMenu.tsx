import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Download, MoreHorizontal, Pencil, Star, Trash } from "lucide-react";
import { cn } from "@/lib/utils";

type FolderActionsMenuProps = {
  folderName: string;
  onRename: () => void;
  onDelete: () => void;
  onDownload?: () => void;
  downloadLabel?: string;
  /** When provided, shows "Add to favorites" / "Remove from favorites". */
  onToggleFavorite?: () => void;
  isFavorite?: boolean;
  trigger?: ReactNode;
  align?: "start" | "center" | "end";
  contentClassName?: string;
};

export function FolderActionsMenu({
  folderName,
  onRename,
  onDelete,
  onDownload,
  downloadLabel = "Download as ZIP",
  onToggleFavorite,
  isFavorite = false,
  trigger,
  align = "end",
  contentClassName,
}: FolderActionsMenuProps) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {trigger ?? (
          <Button type="button" size="icon" variant="ghost" className="h-8 w-8">
            <MoreHorizontal className="h-4 w-4" />
            <span className="sr-only">Folder actions</span>
          </Button>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align={align} className={contentClassName ?? "w-[220px]"}>
        <DropdownMenuLabel>{folderName}</DropdownMenuLabel>
        {onToggleFavorite ? (
          <DropdownMenuItem onClick={onToggleFavorite}>
            <Star className={cn("mr-2 h-4 w-4", isFavorite && "fill-amber-400 text-amber-400")} />
            {isFavorite ? "Remove from favorites" : "Add to favorites"}
          </DropdownMenuItem>
        ) : null}
        {onDownload ? (
          <>
            <DropdownMenuItem onClick={onDownload}>
              <Download className="mr-2 h-4 w-4" />
              {downloadLabel}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        ) : null}
        <DropdownMenuItem onClick={onRename}>
          <Pencil className="mr-2 h-4 w-4" />
          Rename folder
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onDelete} variant="destructive">
          <Trash className="mr-2 h-4 w-4" />
          Delete folder
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
