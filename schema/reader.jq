# Builds a version's reader schema (SPEC §7) from its schema:
#   jq --arg v 1.2 -f reader.jq 1.2.json > 1.2-reader.json
walk(if type == "object" and .additionalProperties == false then del(.additionalProperties) else . end)
| ."$id" = "https://openiqamah.org/schema/\($v)-reader.json"
| .title += " (reader)"
| .properties.openiqamah = { type: "string", pattern: "^\($v | split(".")[0])\\.(0|[1-9][0-9]*)$" }
