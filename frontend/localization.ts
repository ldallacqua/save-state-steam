import { english } from './locale/en';
import { portuguese } from './locale/pt-br';

// O SharedJSContext recebe o idioma da Steam no URL de inicialização.
const steamLanguage = new URLSearchParams(window.location.search).get('LANGUAGE');
const language = (steamLanguage || document.documentElement.lang || navigator.language).toLowerCase();
const inPortuguese = language === 'brazilian' || language === 'portuguese' || language === 'pt' || language.startsWith('pt-');

export const strings = inPortuguese ? portuguese : english;
/** O idioma das páginas do Save State e das datas, no mesmo idioma dos textos. */
export const locale = inPortuguese ? 'pt-BR' : 'en';
