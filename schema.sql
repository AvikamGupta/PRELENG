-- PRLENG - PEARL ENGINE | Universal counterfactual simulation database | MySQL 8.0+
CREATE DATABASE IF NOT EXISTS prleng_db;
USE prleng_db;

CREATE TABLE IF NOT EXISTS domains (
  domain_id INT AUTO_INCREMENT PRIMARY KEY,
  domain_name VARCHAR(100) NOT NULL UNIQUE,
  description TEXT
);
INSERT IGNORE INTO domains (domain_name, description) VALUES
('Healthcare','Health and treatment simulations'),('Business','Business and market simulations'),
('Education','Educational outcome simulations'),('Economics','Economic and financial simulations'),
('Environment','Environmental impact simulations'),('Public Policy','Government and policy simulations'),
('General','Other simulation applications');

CREATE TABLE IF NOT EXISTS entities (
  entity_id BIGINT AUTO_INCREMENT PRIMARY KEY,
  domain_id INT NOT NULL,
  entity_name VARCHAR(150),
  entity_type VARCHAR(100) NOT NULL,
  external_reference VARCHAR(150),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (domain_id) REFERENCES domains(domain_id)
);

CREATE TABLE IF NOT EXISTS variables (
  variable_id INT AUTO_INCREMENT PRIMARY KEY,
  domain_id INT,
  variable_name VARCHAR(100) NOT NULL,
  unit VARCHAR(50),
  data_type ENUM('NUMERIC','CATEGORICAL','BOOLEAN') DEFAULT 'NUMERIC',
  description TEXT,
  FOREIGN KEY (domain_id) REFERENCES domains(domain_id),
  UNIQUE (domain_id, variable_name)
);

CREATE TABLE IF NOT EXISTS entity_observations (
  observation_id BIGINT AUTO_INCREMENT PRIMARY KEY,
  entity_id BIGINT NOT NULL,
  variable_id INT NOT NULL,
  observed_value DECIMAL(15,4),
  categorical_value VARCHAR(255),
  observation_date DATETIME NOT NULL,
  data_source ENUM('ACTUAL','SIMULATED','IMPORTED') DEFAULT 'SIMULATED',
  FOREIGN KEY (entity_id) REFERENCES entities(entity_id),
  FOREIGN KEY (variable_id) REFERENCES variables(variable_id),
  INDEX idx_entity_variable (entity_id, variable_id),
  INDEX idx_observation_date (observation_date)
);

CREATE TABLE IF NOT EXISTS model_versions (
  model_version_id INT AUTO_INCREMENT PRIMARY KEY,
  model_name VARCHAR(150) NOT NULL,
  version_number VARCHAR(50) NOT NULL,
  model_description TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (model_name, version_number)
);

CREATE TABLE IF NOT EXISTS causal_relationships (
  relationship_id INT AUTO_INCREMENT PRIMARY KEY,
  model_version_id INT NOT NULL,
  source_variable_id INT NOT NULL,
  target_variable_id INT NOT NULL,
  coefficient DECIMAL(15,6) NOT NULL,
  evidence_type ENUM('EXPERIMENTAL','OBSERVATIONAL','HYPOTHESIS','EXPERT_ASSUMPTION') DEFAULT 'HYPOTHESIS',
  confidence_level DECIMAL(5,2),
  assumption_notes TEXT,
  FOREIGN KEY (model_version_id) REFERENCES model_versions(model_version_id),
  FOREIGN KEY (source_variable_id) REFERENCES variables(variable_id),
  FOREIGN KEY (target_variable_id) REFERENCES variables(variable_id),
  CHECK (confidence_level IS NULL OR confidence_level BETWEEN 0 AND 100)
);

CREATE TABLE IF NOT EXISTS simulation_scenarios (
  scenario_id BIGINT AUTO_INCREMENT PRIMARY KEY,
  domain_id INT NOT NULL,
  model_version_id INT NOT NULL,
  scenario_name VARCHAR(200) NOT NULL,
  description TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (domain_id) REFERENCES domains(domain_id),
  FOREIGN KEY (model_version_id) REFERENCES model_versions(model_version_id)
);

CREATE TABLE IF NOT EXISTS scenario_interventions (
  intervention_id BIGINT AUTO_INCREMENT PRIMARY KEY,
  scenario_id BIGINT NOT NULL,
  variable_id INT NOT NULL,
  change_type ENUM('ADD','SET','MULTIPLY') NOT NULL,
  change_value DECIMAL(15,4) NOT NULL,
  FOREIGN KEY (scenario_id) REFERENCES simulation_scenarios(scenario_id),
  FOREIGN KEY (variable_id) REFERENCES variables(variable_id)
);

CREATE TABLE IF NOT EXISTS relationship_overrides (
  override_id BIGINT AUTO_INCREMENT PRIMARY KEY,
  scenario_id BIGINT NOT NULL,
  relationship_id INT NOT NULL,
  modified_coefficient DECIMAL(15,6) NOT NULL,
  FOREIGN KEY (scenario_id) REFERENCES simulation_scenarios(scenario_id),
  FOREIGN KEY (relationship_id) REFERENCES causal_relationships(relationship_id),
  UNIQUE (scenario_id, relationship_id)
);

CREATE TABLE IF NOT EXISTS simulation_runs (
  run_id BIGINT AUTO_INCREMENT PRIMARY KEY,
  scenario_id BIGINT NOT NULL,
  run_type ENUM('BASELINE','COUNTERFACTUAL','SENSITIVITY') NOT NULL,
  model_version_id INT NOT NULL,
  execution_status ENUM('PENDING','RUNNING','COMPLETED','FAILED') DEFAULT 'PENDING',
  execution_date TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (scenario_id) REFERENCES simulation_scenarios(scenario_id),
  FOREIGN KEY (model_version_id) REFERENCES model_versions(model_version_id)
);

CREATE TABLE IF NOT EXISTS simulation_results (
  result_id BIGINT AUTO_INCREMENT PRIMARY KEY,
  run_id BIGINT NOT NULL,
  entity_id BIGINT NOT NULL,
  baseline_prediction DECIMAL(15,4),
  counterfactual_prediction DECIMAL(15,4),
  actual_outcome DECIMAL(15,4),
  outcome_difference DECIMAL(15,4),
  FOREIGN KEY (run_id) REFERENCES simulation_runs(run_id),
  FOREIGN KEY (entity_id) REFERENCES entities(entity_id),
  UNIQUE (run_id, entity_id)
);

CREATE TABLE IF NOT EXISTS simulation_result_details (
  detail_id BIGINT AUTO_INCREMENT PRIMARY KEY,
  result_id BIGINT NOT NULL,
  variable_id INT NOT NULL,
  original_value DECIMAL(15,4),
  modified_value DECIMAL(15,4),
  FOREIGN KEY (result_id) REFERENCES simulation_results(result_id),
  FOREIGN KEY (variable_id) REFERENCES variables(variable_id),
  UNIQUE (result_id, variable_id)
);
