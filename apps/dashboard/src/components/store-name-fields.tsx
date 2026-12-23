import { MAX_STORE_NAME } from "@rechop/server/modules/stores/constants";
import { withFieldGroup } from "@rechop/ui/components/form";

import { api } from "../lib/api";
import { handleFormat, handleOf } from "../lib/handle";
import { AiFilled } from "./chat";

const HANDLE_CHECK_MS = 400;

async function handleProblem(handle: string) {
  const { error } = await api.organization.handles({ handle }).get();
  if (error?.status === 409) {
    return { message: "Another store already uses this handle." };
  }
  return error?.status === 422
    ? { message: "This handle is reserved." }
    : undefined;
}

export const StoreNameFields = withFieldGroup({
  defaultValues: { name: "", handle: "" },
  props: {
    aiFilled: new Set<string>(),
    placeholder: "Épices du Monde",
    withHandle: true,
  },
  render: function Render({ aiFilled, group, placeholder, withHandle }) {
    return (
      <>
        <group.AppField
          name="name"
          validators={{
            onSubmit: ({ value }) =>
              value.trim() ? undefined : { message: "Enter a store name." },
          }}
        >
          {(field) => (
            <field.TextField
              autoComplete="organization"
              label={
                <>
                  Store name
                  <AiFilled when={aiFilled.has("name")} />
                </>
              }
              maxLength={MAX_STORE_NAME}
              onChange={({ target }) => {
                const derived =
                  group.getFieldValue("handle") === handleOf(field.state.value);
                field.handleChange(target.value);
                if (withHandle && derived) {
                  group.setFieldValue("handle", handleOf(target.value));
                }
              }}
              placeholder={placeholder}
            />
          )}
        </group.AppField>
        {withHandle ? (
          <group.AppField
            name="handle"
            validators={{
              onChange: ({ value }) => handleFormat(value),
              onChangeAsyncDebounceMs: HANDLE_CHECK_MS,
              onChangeAsync: ({ value }) => handleProblem(value),
            }}
          >
            {(field) => (
              <field.TextField
                autoCapitalize="none"
                description={
                  field.state.meta.isValidating
                    ? "Checking…"
                    : "Your store’s unique name in Rechop and its API. It can’t be changed later."
                }
                label={
                  <>
                    Handle
                    <AiFilled when={aiFilled.has("handle")} />
                  </>
                }
                placeholder={handleOf(placeholder)}
                spellCheck={false}
              />
            )}
          </group.AppField>
        ) : null}
      </>
    );
  },
});
