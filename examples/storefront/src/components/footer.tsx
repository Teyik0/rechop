import { Link } from "@tanstack/react-router";

import { useShop } from "../lib/shop";

export function Footer() {
  const { prefix, store, texts } = useShop();
  const params = { locale: prefix };
  return (
    <footer className="border-line bg-card mt-16 border-t">
      <div className="text-mute mx-auto grid max-w-6xl gap-4 px-5 py-8 text-sm sm:px-8">
        <Link
          className="text-ink link w-fit font-semibold"
          params={params}
          to="/{-$locale}/withdrawal"
        >
          {texts.withdraw}
        </Link>
        <ul className="flex flex-wrap gap-x-6 gap-y-2">
          <li>
            <Link className="link" params={params} to="/{-$locale}/terms">
              {texts.terms}
            </Link>
          </li>
          <li>
            <Link className="link" params={params} to="/{-$locale}/privacy">
              {texts.privacy}
            </Link>
          </li>
          <li>
            <Link className="link" params={params} to="/{-$locale}/legal">
              {texts.legal}
            </Link>
          </li>
          {store.contactEmail ? (
            <li>
              <a className="link" href={`mailto:${store.contactEmail}`}>
                {texts.contact}
              </a>
            </li>
          ) : null}
        </ul>
        <p>© {store.name}</p>
      </div>
    </footer>
  );
}
