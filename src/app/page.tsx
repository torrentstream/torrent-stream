import { MediaBrowser } from "@/components/catalog/media-browser";

// Rendered on each request (the layout reads cookies), so the browser reads
// its filters from the address at once and needs no loading fallback.
export default function BrowsePage() {
	return <MediaBrowser />;
}
