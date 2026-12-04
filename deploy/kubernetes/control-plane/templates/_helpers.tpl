{{- define "hos.labels" -}}
app.kubernetes.io/name: hindsight-os
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end }}
{{- define "hos.dist" -}}/opt/hos/node_modules/@vectorize-io/hindsight-os/dist{{- end }}
{{- define "hos.serverEnv" -}}
- name: HOS_PROCESS_ROLE
  value: {{ .role | quote }}
- name: NODE_ENV
  value: production
- name: HOS_SERVER_HOST
  value: "0.0.0.0"
- name: HOS_SERVER_PORT
  value: "4800"
- name: HOS_INSTANCE_DIR
  value: /instance
- name: HOS_SHARED_ASSET_DIR
  value: /instance/assets
- name: HOS_MIGRATIONS_DIR
  value: {{ include "hos.dist" .root }}/migrations
- name: HOS_AGENT_MCP_BIN
  value: {{ include "hos.dist" .root }}/agent-mcp.js
- name: HOS_AGENT_API_URL
  value: http://{{ .root.Release.Name }}-api:4800
- name: HOS_WEB_URL
  value: {{ .root.Values.publicUrl | quote }}
- name: HOS_PUBLIC_URL
  value: {{ .root.Values.publicUrl | quote }}
- name: HOS_HINDSIGHT_URL
  value: {{ .root.Values.memoryUrl | quote }}
{{- if .root.Values.browser.enabled }}
- name: HOS_BROWSER_RELAY_URL
  value: http://{{ .root.Release.Name }}-browser:9222
{{- end }}
{{- if .root.Values.smokeMode }}
- name: HOS_HINDSIGHT_MODE
  value: fake
- name: HOS_FAKE_ADAPTER
  value: "1"
{{- end }}
{{- end }}
