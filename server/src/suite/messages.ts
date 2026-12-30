import type { Lang } from '../auth/sso-messages.ts';

/** The messages of errors for the callers of the suite interfaces, which show them to the person as they are. */
const FI: Record<string, string> = {
  'You do not have permission to do this': 'Sinulla ei ole oikeutta tähän.',
  'Some fields are invalid': 'Osa tiedoista ei kelpaa.',
  'The body must be a JSON object': 'Pyynnön sisällön pitää olla JSON-olio.',
  'The key was used for another request': 'Samaa tunnistetta on käytetty toiseen pyyntöön.',
  'There is a project of this already': 'Tästä on jo projekti.',
  'The request is too large': 'Pyyntö on liian suuri.',
  'The application has data already': 'Sovelluksessa on jo tietoja.',
  'The document is not valid': 'Asiakirja ei kelpaa.',
  'The format or its version is not supported': 'Tiedoston muotoa tai sen versiota ei tueta.',
  'Internal server error': 'Palvelimella tapahtui virhe.',
  'Not found': 'Ei löytynyt.',
};

export const suiteText = (message: string, lang: Lang): string => (lang === 'fi' ? (FI[message] ?? message) : message);
