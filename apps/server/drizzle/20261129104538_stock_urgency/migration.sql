CREATE INDEX "Inventory_urgency_name_id_idx" ON "Inventory" ((case
    when "quantity" < coalesce("leastUsage", 1) then 0
    when "quantity" <= "lowStockAt" or "quantity" < coalesce("mostUsage", 0) then 1
    else 2 end),"name","id");