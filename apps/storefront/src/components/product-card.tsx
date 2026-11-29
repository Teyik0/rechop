import type { publicListItem } from "@spice-world/server/modules/products/model";

import { formatPrice } from "../lib/format";

export function ProductCard({
  family,
  fresh = false,
  product,
}: {
  family?: string;
  fresh?: boolean;
  product: publicListItem;
}) {
  const out = product.stockState === "out";
  const badge = (out && "Épuisé") || (fresh && "Nouveau");
  return (
    <li className={out ? "card out" : "card"}>
      <a className="hit" href={`/produits/${product.slug}`}>
        <div className="shot fog">
          {product.img && product.imgMedium ? (
            <img
              alt=""
              height={400}
              loading="lazy"
              sizes="(max-width: 900px) 50vw, 25vw"
              src={product.imgMedium}
              srcSet={`${product.img} 128w, ${product.imgMedium} 500w`}
              width={300}
            />
          ) : null}
          {badge ? <span className="badge mono">{badge}</span> : null}
          <span aria-hidden="true" className="quick mono">
            Voir le produit
          </span>
        </div>
        <div className="card-t">
          <h3>{product.name}</h3>
          {product.priceMin === null ? null : (
            <span className="mono">
              {product.priceMin === product.priceMax ? "" : "dès "}
              {formatPrice(product.priceMin)}
            </span>
          )}
        </div>
        {family ? <p className="mono dim fam">{family}</p> : null}
      </a>
    </li>
  );
}
