export const SCOPES: Record<string, string> = {
  email: "Lire votre adresse e-mail",
  offline_access: "Garder l’accès quand vous n’êtes pas là",
  openid: "Vous identifier",
  profile: "Lire votre nom et votre photo",
  "shop:read": "Consulter le catalogue et votre panier",
  "shop:write": "Modifier votre panier",
};

export const AGENT_PERKS = [
  "Cherche dans le catalogue",
  "Accès révocable à tout moment",
  "Ne paie jamais à votre place",
] as const;
