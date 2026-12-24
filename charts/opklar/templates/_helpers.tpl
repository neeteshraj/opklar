{{/*
What the chart's resources are called. A release installed when the chart was called oriel keeps its names, which senders
inside the cluster use: its own name says so, or its query API is there by that name.
*/}}
{{- define "opklar.name" -}}
{{- if .Values.nameOverride -}}{{ .Values.nameOverride }}
{{- else if or (contains "oriel" .Release.Name) (lookup "v1" "Service" .Release.Namespace (printf "%s-oriel-query-api" .Release.Name | trunc 63 | trimSuffix "-")) -}}oriel
{{- else -}}{{ .Chart.Name }}
{{- end -}}
{{- end -}}

{{- define "opklar.fullname" -}}
{{- $name := include "opklar.name" . -}}
{{- if contains $name .Release.Name -}}{{ .Release.Name | trunc 63 | trimSuffix "-" }}{{- else -}}{{ printf "%s-%s" .Release.Name $name | trunc 63 | trimSuffix "-" }}{{- end -}}
{{- end -}}

{{- define "opklar.labels" -}}
app.kubernetes.io/name: {{ include "opklar.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version }}
{{- end -}}

{{- define "opklar.secretName" -}}
{{- .Values.existingSecret | default (include "opklar.fullname" .) -}}
{{- end -}}

{{- define "opklar.image" -}}
{{ .Values.image.repository }}:{{ .Values.image.tag | default .Chart.AppVersion }}
{{- end -}}

{{/* Environment shared by every container. */}}
{{- define "opklar.env" -}}
- name: KAFKA_BROKERS
  value: {{ required "kafka.brokers is required" .Values.kafka.brokers | quote }}
{{- if .Values.kafka.tls }}
- name: KAFKA_TLS
  value: "true"
{{- end }}
{{- with .Values.kafka.caFile }}
- name: KAFKA_CA_FILE
  value: {{ . | quote }}
{{- end }}
{{- if .Values.kafka.sasl.mechanism }}
- name: KAFKA_SASL_MECHANISM
  value: {{ .Values.kafka.sasl.mechanism | quote }}
- name: KAFKA_SASL_USERNAME
  value: {{ required "kafka.sasl.username is required with a SASL mechanism" .Values.kafka.sasl.username | quote }}
- name: KAFKA_SASL_PASSWORD
  valueFrom: { secretKeyRef: { name: {{ include "opklar.secretName" . }}, key: KAFKA_SASL_PASSWORD } }
{{- end }}
- name: CLICKHOUSE_URL
  valueFrom: { secretKeyRef: { name: {{ include "opklar.secretName" . }}, key: CLICKHOUSE_URL } }
- name: REDIS_URL
  valueFrom: { secretKeyRef: { name: {{ include "opklar.secretName" . }}, key: REDIS_URL } }
{{- if .Values.otel.endpoint }}
- name: OTEL_EXPORTER_OTLP_ENDPOINT
  value: {{ .Values.otel.endpoint | quote }}
- name: OTEL_METRICS_EXPORTER
  value: otlp
- name: OTEL_TRACES_SAMPLER
  value: parentbased_traceidratio
- name: OTEL_TRACES_SAMPLER_ARG
  value: {{ .Values.otel.traceSampleRatio | quote }}
{{- else }}
- name: OTEL_TRACES_EXPORTER
  value: none
- name: OTEL_METRICS_EXPORTER
  value: none
{{- end }}
- name: OTEL_LOGS_EXPORTER
  value: none
{{- end -}}

{{/* Single sign-on, for the query API only: the client secret stays out of the other pods. */}}
{{- define "opklar.oidcEnv" -}}
- name: OIDC_ISSUER
  value: {{ .Values.oidc.issuer | quote }}
- name: OIDC_CLIENT_ID
  value: {{ required "oidc.clientId is required with oidc.issuer" .Values.oidc.clientId | quote }}
- name: OIDC_CLIENT_SECRET
  valueFrom: { secretKeyRef: { name: {{ include "opklar.secretName" . }}, key: OIDC_CLIENT_SECRET } }
- name: OIDC_NAME
  value: {{ .Values.oidc.name | quote }}
- name: OIDC_REDIRECT_URL
  value: {{ .Values.oidc.redirectUrl | quote }}
- name: OIDC_ALLOWED_DOMAINS
  value: {{ .Values.oidc.allowedDomains | quote }}
- name: OIDC_DEFAULT_PROJECT
  value: {{ .Values.oidc.defaultProject | quote }}
- name: OIDC_DEFAULT_ROLE
  value: {{ .Values.oidc.defaultRole | quote }}
- name: OIDC_TRUST_MFA
  value: {{ .Values.oidc.trustMfa | toString | quote }}
- name: OIDC_ONLY
  value: {{ .Values.oidc.only | toString | quote }}
{{- end -}}


{{/* SAML single sign-on, for the query API only. */}}
{{- define "opklar.samlEnv" -}}
- name: SAML_ENTRY_POINT
  value: {{ .Values.saml.entryPoint | quote }}
- name: SAML_IDP_CERT
  value: {{ required "saml.idpCert is required with saml.entryPoint" .Values.saml.idpCert | quote }}
- name: SAML_IDP_ENTITY_ID
  value: {{ .Values.saml.idpEntityId | quote }}
- name: SAML_SP_ENTITY_ID
  value: {{ .Values.saml.spEntityId | quote }}
- name: SAML_ACS_URL
  value: {{ .Values.saml.acsUrl | quote }}
- name: SAML_NAME
  value: {{ .Values.saml.name | quote }}
- name: SAML_ALLOWED_DOMAINS
  value: {{ .Values.saml.allowedDomains | quote }}
- name: SAML_DEFAULT_PROJECT
  value: {{ .Values.saml.defaultProject | quote }}
- name: SAML_DEFAULT_ROLE
  value: {{ .Values.saml.defaultRole | quote }}
- name: SAML_TRUST_MFA
  value: {{ .Values.saml.trustMfa | toString | quote }}
- name: SAML_ONLY
  value: {{ .Values.saml.only | toString | quote }}
{{- end -}}


{{/* SCIM provisioning, for the query API only: the token stays in the Secret. */}}
{{- define "opklar.scimEnv" -}}
- name: SCIM_TOKEN
  valueFrom: { secretKeyRef: { name: {{ include "opklar.secretName" . }}, key: SCIM_TOKEN } }
- name: SCIM_DEFAULT_PROJECT
  value: {{ .Values.scim.defaultProject | quote }}
- name: SCIM_DEFAULT_ROLE
  value: {{ .Values.scim.defaultRole | quote }}
- name: SCIM_GROUPS
  value: {{ .Values.scim.groups | quote }}
{{- end -}}


{{/* Check secrets, for the query API only: the key stays in the Secret. */}}
{{- define "opklar.secretsEnv" -}}
- name: SECRETS_KEY
  valueFrom: { secretKeyRef: { name: {{ include "opklar.secretName" . }}, key: SECRETS_KEY, optional: true } }
{{- end -}}
