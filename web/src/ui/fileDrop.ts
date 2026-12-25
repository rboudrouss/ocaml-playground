const hasFiles = (e: React.DragEvent) => e.dataTransfer.types.includes("Files");

export const fileDrop = (onFiles: (items: DataTransferItemList) => void) => ({
  onDragOver: (e: React.DragEvent) => { if (hasFiles(e)) e.preventDefault(); },
  onDrop: (e: React.DragEvent) => {
    if (e.defaultPrevented || !hasFiles(e)) return;
    e.preventDefault();
    onFiles(e.dataTransfer.items);
  },
});
