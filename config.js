// Paramètres du projet Supabase (Project Settings > API).
// La clé publishable / anon est faite pour être publique : la sécurité vient du login + des règles RLS.
// Ne JAMAIS mettre ici la clé secret / service_role.

export const SUPABASE_URL = 'https://qhybwmvdqwyikcvtzbht.supabase.co';
export const SUPABASE_ANON_KEY = 'sb_publishable_WpsVhSvDIDps7ItisFoI7Q_BA-BFLHx';

// Nom affiché sur le site
export const GROUP_NAME = 'SARK MAGELAN';

// Domaine ajouté au pseudo pour se connecter : "nova" -> "nova@sark.local"
// (les comptes sont créés dans Supabase avec ces adresses, aucun email n'est envoyé)
export const LOGIN_DOMAIN = 'sark.local';
