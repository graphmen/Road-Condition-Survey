const base = (process.env.GEOSERVER_URL || "http://geoserver:8080/geoserver").replace(/\/$/, "");
const user = process.env.GEOSERVER_ADMIN_USER || "admin";
const pass = process.env.GEOSERVER_ADMIN_PASSWORD || "";
const dbPassword = process.env.POSTGRES_PASSWORD || "";
const auth = "Basic " + Buffer.from(`${user}:${pass}`).toString("base64");

const roadLayers = [
  ["survey_sealed_roads", "gs_survey_sealed_roads"],
  ["survey_gravel_roads", "gs_survey_gravel_roads"],
  ["survey_earth_roads", "gs_survey_earth_roads"],
];

const pointLayers = [
  "survey_bridges",
  "survey_footbridges",
  "survey_rail_crossings",
  "survey_tollgates",
  "survey_drifts",
  "survey_culverts",
  "survey_piped_causeways",
  "survey_shelvets",
  "survey_grids",
  "survey_catchpits",
  "survey_laybys",
  "survey_busstops",
  "survey_junctions",
  "survey_road_ruptures",
  "survey_road_signs",
  "survey_traffic_calming",
  "survey_traffic_lights",
  "survey_streetlights",
];

function xmlEscape(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

async function sleep(ms) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function request(path, { method = "GET", body, contentType } = {}) {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: {
      Authorization: auth,
      Accept: "application/json",
      ...(contentType ? { "Content-Type": contentType } : {}),
    },
    body,
  });
  const text = await response.text();
  return { status: response.status, text };
}

async function waitForGeoServer() {
  for (let attempt = 1; attempt <= 60; attempt++) {
    try {
      const response = await fetch(`${base}/web/`, { redirect: "manual" });
      if (response.status < 500) return;
    } catch {
      // GeoServer is still starting.
    }
    console.log(`Waiting for GeoServer (${attempt}/60)`);
    await sleep(5000);
  }
  throw new Error("GeoServer did not become ready");
}

function alreadyExists(status, text) {
  return status === 409 || /already exists/i.test(text);
}

async function ensureWorkspace() {
  const existing = await request("/rest/workspaces/road_condition.json");
  if (existing.status === 200) return;
  const created = await request("/rest/workspaces", {
    method: "POST",
    contentType: "application/json",
    body: JSON.stringify({ workspace: { name: "road_condition" } }),
  });
  if (created.status >= 300 && !alreadyExists(created.status, created.text)) {
    throw new Error(`Workspace create failed (${created.status}): ${created.text}`);
  }
}

async function ensureStore() {
  const existing = await request("/rest/workspaces/road_condition/datastores/roads_postgis.json");
  if (existing.status === 200) return;
  const xml = `<dataStore>
  <name>roads_postgis</name>
  <connectionParameters>
    <entry key="dbtype">postgis</entry>
    <entry key="host">db</entry>
    <entry key="port">5432</entry>
    <entry key="database">postgres</entry>
    <entry key="schema">public</entry>
    <entry key="user">postgres</entry>
    <entry key="passwd">${xmlEscape(dbPassword)}</entry>
    <entry key="Expose primary keys">true</entry>
  </connectionParameters>
</dataStore>`;
  const created = await request("/rest/workspaces/road_condition/datastores", {
    method: "POST",
    contentType: "application/xml",
    body: xml,
  });
  if (created.status >= 300 && !alreadyExists(created.status, created.text)) {
    throw new Error(`Datastore create failed (${created.status}): ${created.text}`);
  }
}

function featureTypeXml(name, nativeName) {
  return `<featureType>
  <name>${name}</name>
  <nativeName>${nativeName}</nativeName>
  <srs>EPSG:4326</srs>
  <enabled>true</enabled>
</featureType>`;
}

const conditionColors = [
  ["good", "#006633"],
  ["fair", "#f59e0b"],
  ["poor", "#dc2626"],
  ["mixed", "#7c3aed"],
  ["under_construction", "#2563eb"],
];

function conditionFilter(property, value) {
  return `<ogc:Filter>
    <ogc:PropertyIsEqualTo>
      <ogc:Function name="strToLowerCase">
        <ogc:PropertyName>${property}</ogc:PropertyName>
      </ogc:Function>
      <ogc:Literal>${value}</ogc:Literal>
    </ogc:PropertyIsEqualTo>
  </ogc:Filter>`;
}

function lineSymbol(color, width) {
  return `<LineSymbolizer>
    <Stroke>
      <CssParameter name="stroke">${color}</CssParameter>
      <CssParameter name="stroke-width">${width}</CssParameter>
      <CssParameter name="stroke-linecap">round</CssParameter>
      <CssParameter name="stroke-linejoin">round</CssParameter>
    </Stroke>
  </LineSymbolizer>`;
}

function pointSymbol(color, size) {
  return `<PointSymbolizer>
    <Graphic>
      <Mark>
        <WellKnownName>circle</WellKnownName>
        <Fill><CssParameter name="fill">${color}</CssParameter></Fill>
        <Stroke>
          <CssParameter name="stroke">#ffffff</CssParameter>
          <CssParameter name="stroke-width">1.5</CssParameter>
        </Stroke>
      </Mark>
      <Size>${size}</Size>
    </Graphic>
  </PointSymbolizer>`;
}

function conditionSld(styleName, property, geometry) {
  const rules = conditionColors.map(([value, color]) => {
    const symbol = geometry === "line"
      ? `${lineSymbol("#ffffff", 6)}${lineSymbol(color, 3)}`
      : pointSymbol(color, 9);
    return `<Rule>
      <Name>${value}</Name>
      <Title>${value}</Title>
      ${conditionFilter(property, value)}
      ${symbol}
    </Rule>`;
  }).join("");
  const fallback = geometry === "line"
    ? `${lineSymbol("#ffffff", 5)}${lineSymbol("#6b7280", 2)}`
    : pointSymbol("#6b7280", 8);
  return `<?xml version="1.0" encoding="UTF-8"?>
<StyledLayerDescriptor version="1.0.0"
  xmlns="http://www.opengis.net/sld"
  xmlns:ogc="http://www.opengis.net/ogc"
  xmlns:xlink="http://www.w3.org/1999/xlink"
  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
  xsi:schemaLocation="http://www.opengis.net/sld StyledLayerDescriptor.xsd">
  <NamedLayer>
    <Name>${styleName}</Name>
    <UserStyle>
      <Title>${styleName}</Title>
      <FeatureTypeStyle>
        ${rules}
        <Rule>
          <Name>unknown</Name>
          <Title>unknown</Title>
          <ElseFilter/>
          ${fallback}
        </Rule>
      </FeatureTypeStyle>
    </UserStyle>
  </NamedLayer>
</StyledLayerDescriptor>`;
}

async function ensureStyle(name, sld) {
  const existing = await request(`/rest/workspaces/road_condition/styles/${name}.json`);
  const path = existing.status === 200
    ? `/rest/workspaces/road_condition/styles/${name}`
    : `/rest/workspaces/road_condition/styles?name=${name}`;
  const saved = await request(path, {
    method: existing.status === 200 ? "PUT" : "POST",
    contentType: "application/vnd.ogc.sld+xml",
    body: sld,
  });
  if (saved.status >= 300 && !alreadyExists(saved.status, saved.text)) {
    throw new Error(`Style ${name} failed (${saved.status}): ${saved.text}`);
  }
}

async function assignStyle(layerName, styleName) {
  const assigned = await request(`/rest/layers/road_condition:${layerName}`, {
    method: "PUT",
    contentType: "application/xml",
    body: `<layer>
      <defaultStyle>
        <name>${styleName}</name>
        <workspace>road_condition</workspace>
      </defaultStyle>
    </layer>`,
  });
  if (assigned.status >= 300) {
    throw new Error(`Style assign ${layerName} failed (${assigned.status}): ${assigned.text}`);
  }
  console.log(`Styled ${layerName} with ${styleName}`);
}

async function ensureLayer(name, nativeName) {
  const xml = featureTypeXml(name, nativeName);
  const existing = await request(
    `/rest/workspaces/road_condition/datastores/roads_postgis/featuretypes/${name}.json`
  );
  if (existing.status === 200) {
    const refreshed = await request(
      `/rest/workspaces/road_condition/datastores/roads_postgis/featuretypes/${name}?recalculate=nativebbox,latlonbbox`,
      { method: "PUT", contentType: "application/xml", body: xml }
    );
    if (refreshed.status >= 300) {
      throw new Error(`Layer ${name} refresh failed (${refreshed.status}): ${refreshed.text}`);
    }
    console.log(`Layer refreshed: ${name}`);
    return;
  }
  const created = await request(
    `/rest/workspaces/road_condition/datastores/roads_postgis/featuretypes?recalculate=nativebbox,latlonbbox`,
    { method: "POST", contentType: "application/xml", body: xml }
  );
  if (created.status >= 300 && !alreadyExists(created.status, created.text)) {
    throw new Error(`Layer ${name} failed (${created.status}): ${created.text}`);
  }
  console.log(`Published ${name}`);
}

const pointCondition = {
  survey_bridges: "bridge_condition",
  survey_footbridges: "footbridge_condition",
  survey_rail_crossings: "rail_crossing_condition",
  survey_tollgates: "tollgate_condition",
  survey_drifts: "drift_condition",
  survey_culverts: "culvet_serviceability",
  survey_piped_causeways: "causeway_condition",
  survey_shelvets: "shelvet_condition",
  survey_grids: "grid_condition",
  survey_catchpits: "catchpit_condition",
  survey_laybys: "layby_condition",
  survey_busstops: "busstop_condition",
  survey_junctions: "junction_condition",
  survey_road_ruptures: "rupture_condition",
  survey_road_signs: "sign_condition",
  survey_traffic_calming: "traffic_calming_condition",
  survey_traffic_lights: "traffic_lights_condition",
  survey_streetlights: "streetlight_condition",
};

if (!pass || !dbPassword) {
  throw new Error("GEOSERVER_ADMIN_PASSWORD and POSTGRES_PASSWORD are required");
}

await waitForGeoServer();
await ensureWorkspace();
await ensureStore();

await ensureStyle("condition_line", conditionSld("condition_line", "road_condition", "line"));
for (const [name, property] of Object.entries(pointCondition)) {
  await ensureStyle(`${name}_condition`, conditionSld(`${name}_condition`, property, "point"));
}

for (const [name, nativeName] of roadLayers) {
  await ensureLayer(name, nativeName);
  await assignStyle(name, "condition_line");
}
for (const name of pointLayers) {
  await ensureLayer(name, name);
  await assignStyle(name, `${name}_condition`);
}

const networkSld = `<?xml version="1.0" encoding="UTF-8"?>
<StyledLayerDescriptor version="1.0.0" xmlns="http://www.opengis.net/sld">
  <NamedLayer>
    <Name>road_network_line</Name>
    <UserStyle>
      <FeatureTypeStyle>
        <Rule>${lineSymbol("#6b7280", 1.5)}</Rule>
      </FeatureTypeStyle>
    </UserStyle>
  </NamedLayer>
</StyledLayerDescriptor>`;
await ensureStyle("road_network_line", networkSld);
await ensureLayer("ref_road_network", "ref_road_network");
await assignStyle("ref_road_network", "road_network_line");

console.log("GeoServer workspace road_condition is ready");
