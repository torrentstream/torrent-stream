"use client";
import {
	createContext,
	useCallback,
	useContext,
	useEffect,
	useState,
} from "react";
import { type Language, type TranslationValues, translate } from "@/lib/i18n";

// The language is the profile's; the server renders the page in it. Before
// a profile is picked, one can be chosen here, for the profile then picked.
const LanguageContext = createContext({
	language: "en" as Language,
	/** Chosen before a profile was picked, if one was. */
	picked: undefined as Language | undefined,
	pick: (_language: Language) => {},
	t: (text: string, _values?: TranslationValues) => text,
});

export function LanguageProvider({
	language: profileLanguage,
	children,
}: {
	language: Language;
	children: React.ReactNode;
}) {
	const [picked, pick] = useState<Language>();
	const language = picked ?? profileLanguage;
	useEffect(() => {
		document.documentElement.lang = language;
	}, [language]);
	const t = useCallback(
		(text: string, values?: TranslationValues) =>
			translate(text, language, values),
		[language],
	);
	return (
		<LanguageContext.Provider value={{ language, picked, pick, t }}>
			{children}
		</LanguageContext.Provider>
	);
}

export function useLanguage() {
	return useContext(LanguageContext);
}
