// Panels the app puts over the player through movi-player's public overlay and
// playlist APIs (showOverlay, playlist, itemchange). The overlays live in the
// player's shadow DOM, so they are built as plain elements and styled here,
// borrowing the button classes (.movi-resume-btn, -yes, -no) and the chrome
// variables of movi-player's own resume dialog. Re-check them when upgrading.

import type { MoviElement } from "movi-player/element/slim";

type Cleanup = () => void;

const OVERLAY_STYLES = `
	.app-prompt {
		box-sizing: border-box;
		display: flex; flex-direction: column; gap: 14px;
		width: min(360px, calc(100% - 32px));
		padding: 18px 20px;
		background: var(--movi-chrome-bg);
		border: 1px solid var(--movi-chrome-border);
		border-radius: var(--movi-radius-panel);
		box-shadow: 0 8px 32px rgba(0, 0, 0, 0.5);
		color: rgba(255, 255, 255, 0.92);
		font-family: 'Inter', -apple-system, sans-serif;
		animation: movi-resume-slide-up 0.3s ease;
	}
	.app-prompt-heading { margin: 0; font-size: 12px; font-weight: 500; opacity: .7; text-transform: uppercase; letter-spacing: .04em; }
	.app-prompt-title { margin: 0; font-size: 15px; font-weight: 600; line-height: 1.4; overflow-wrap: anywhere; }
	.app-prompt-text { margin: 0; font-size: 14px; line-height: 1.5; }
	.app-prompt-text strong { color: var(--movi-primary); }
	.app-prompt-buttons { display: flex; flex-wrap: wrap; gap: 8px; }
	.app-prompt-buttons .movi-resume-btn { flex: 1 1 auto; min-height: 40px; font-size: 13px; }
	.app-prompt-buttons .movi-resume-btn:focus-visible {
		box-shadow: 0 0 0 3px #fff, 0 0 0 6px rgba(0, 0, 0, 0.5) !important;
	}
	@container movi-host (max-width: 480px) {
		.app-prompt { padding: 14px 16px; gap: 12px; }
	}
`;

function ensureStyles(player: MoviElement) {
	const root = player.shadowRoot;
	if (!root || root.querySelector("style[data-app-overlays]")) return;
	const style = document.createElement("style");
	style.dataset.appOverlays = "";
	style.textContent = OVERLAY_STYLES;
	root.append(style);
}

function element<K extends keyof HTMLElementTagNameMap>(
	tag: K,
	className: string,
	text?: string,
) {
	const node = document.createElement(tag);
	node.className = className;
	if (text !== undefined) node.textContent = text;
	return node;
}

function button(label: string, primary: boolean, onClick: () => void) {
	const node = element(
		"button",
		`movi-resume-btn ${primary ? "movi-resume-yes" : "movi-resume-no"}`,
		label,
	);
	node.type = "button";
	node.addEventListener("click", onClick);
	return node;
}

/** Formats seconds as 1:02:03 or 2:03. */
export function formatPlaybackTime(seconds: number) {
	const total = Math.max(0, Math.floor(seconds));
	const hours = Math.floor(total / 3600);
	const minutes = Math.floor((total % 3600) / 60);
	const rest = String(total % 60).padStart(2, "0");
	return hours
		? `${hours}:${String(minutes).padStart(2, "0")}:${rest}`
		: `${minutes}:${rest}`;
}

/**
 * Asks whether to resume. `text` holds a "{time}" placeholder, shown
 * highlighted. Shown before the source loads, so either answer starts it.
 */
export function showResumePrompt(
	player: MoviElement,
	options: {
		text: string;
		time: string;
		resumeLabel: string;
		restartLabel: string;
		onResume: () => void;
		onRestart: () => void;
	},
): Cleanup {
	ensureStyles(player);
	const panel = element("div", "app-prompt");
	panel.setAttribute("role", "dialog");
	const text = element("p", "app-prompt-text");
	const [before, after = ""] = options.text.split("{time}");
	text.append(before, element("strong", "", options.time), after);
	const buttons = element("div", "app-prompt-buttons");
	const resume = button(options.resumeLabel, true, options.onResume);
	buttons.append(
		resume,
		button(options.restartLabel, false, options.onRestart),
	);
	panel.append(text, buttons);
	panel.setAttribute("aria-label", text.textContent ?? "");
	player.showOverlay({ id: "resume", content: panel, placement: "center" });
	resume.focus({ preventScroll: true });
	return () => player.hideOverlay("resume");
}

/**
 * Gives the player previous and next buttons (and their keys and lock-screen
 * pair) for the neighbouring episodes there are, through a queue the page
 * loads itself, through `onStep`.
 */
export function queueEpisodes(
	player: MoviElement,
	options: {
		title: string;
		previousTitle?: string;
		nextTitle?: string;
		/** Called with -1 for the previous episode, 1 for the next. */
		onStep: (step: -1 | 1) => void;
	},
): Cleanup {
	const items = [
		...(options.previousTitle
			? [{ id: "previous", title: options.previousTitle }]
			: []),
		{ id: "current", title: options.title },
		...(options.nextTitle ? [{ id: "next", title: options.nextTitle }] : []),
	];
	const current = options.previousTitle ? 1 : 0;
	const onItemChange = (event: Event) => {
		event.preventDefault();
		const { index } = (event as CustomEvent<{ index: number }>).detail;
		// Stays on this item until the page has loaded the other one.
		player.playlistIndex = current;
		if (index !== current) options.onStep(index < current ? -1 : 1);
	};
	player.addEventListener("itemchange", onItemChange);
	player.playlist = items;
	player.playlistIndex = current;
	setControlToken(player, "noprev", !options.previousTitle);
	setControlToken(player, "nonext", !options.nextTitle);
	return () => {
		player.removeEventListener("itemchange", onItemChange);
		player.playlist = null;
		setControlToken(player, "noprev", false);
		setControlToken(player, "nonext", false);
	};
}

function setControlToken(player: MoviElement, token: string, on: boolean) {
	const tokens = new Set(
		(player.getAttribute("controlslist") || "").split(/\s+/).filter(Boolean),
	);
	if (on) tokens.add(token);
	else tokens.delete(token);
	if (tokens.size) player.setAttribute("controlslist", [...tokens].join(" "));
	else player.removeAttribute("controlslist");
}
