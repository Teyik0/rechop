import { MAX_STORE_NAME } from "@rechop/server/modules/stores/constants";
import { handleOf } from "@rechop/server/modules/stores/handle";
import { withFieldGroup } from "@rechop/ui/components/form";

import { api } from "../lib/api";
import { handleFormat } from "../lib/handle";
import { m } from "../paraglide/messages";
import { AiFilled } from "./chat";

const HANDLE_CHECK_MS = 400;

async function handleProblem(handle: string) {
  const { error } = await api.organization.handles({ handle }).get();
  if (error?.status === 409) {
    return { message: m.refusal_store_handle_taken() };
  }
  return error?.status === 422
    ? { message: m.refusal_store_handle_reserved() }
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
              value.trim()
                ? undefined
                : { message: m.common_store_name_missing() },
          }}
        >
          {(field) => (
            <field.TextField
              autoComplete="organization"
              label={
                <>
                  {m.common_store_name()}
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
              required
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
                    ? m.common_handle_checking()
                    : m.common_handle_hint()
                }
                label={
                  <>
                    {m.common_handle()}
                    <AiFilled when={aiFilled.has("handle")} />
                  </>
                }
                placeholder={handleOf(placeholder)}
                required
                spellCheck={false}
              />
            )}
          </group.AppField>
        ) : null}
      </>
    );
  },
});
