import { Link } from "lucide-react";
import { examples, type Example } from "../lib/examples";
import { withoutLink } from "../lib/share";

type Props = { onOpen: (e: Example) => void; onCopied: (text: string) => void };

export function Examples({ onOpen, onCopied }: Props) {
  const linkOf = (e: Example) => {
    const url = new URL(withoutLink());
    url.searchParams.set("example", e.name);
    return url.href;
  };
  return (
    <div className="side-panel">
      <div className="side-title"><span>EXAMPLES</span></div>
      <div className="examples">
        {examples.map((e) => (
          <div key={e.name} className="example">
            <div className="example-title">{e.title}</div>
            <div className="example-text">{e.description}</div>
            <div className="example-actions">
              <button onClick={() => onOpen(e)}>Add to my files</button>
              <button title="Copy a link that opens it in a temporary session"
                onClick={() => navigator.clipboard.writeText(linkOf(e)).then(() => onCopied("Link copied"))}>
                <Link size={12} /> Link
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
