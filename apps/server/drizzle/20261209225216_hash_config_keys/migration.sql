-- configKey() now stores the sha256 of the canonical text of a line's choices.
UPDATE "CartItem" SET "c_configKey" = encode(sha256(convert_to("c_configKey", 'UTF8')), 'hex') WHERE "c_configKey" <> '';--> statement-breakpoint
UPDATE "OrderItem" SET "configKey" = encode(sha256(convert_to("configKey", 'UTF8')), 'hex') WHERE "configKey" <> '';
