//! Air density and viscosity from temperature, altitude and humidity.

use crate::math::{exp, pow};
use serde::{Deserialize, Serialize};

/// Weather the flight model needs. Trackman normalises its tour averages to 25 °C (77 °F),
/// sea level and no wind (Trackman "Normalization" settings), so that is the default.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Weather {
    pub temp_c: f64,
    pub altitude_m: f64,
    /// Relative humidity, 0..1.
    pub humidity: f64,
}

impl Default for Weather {
    fn default() -> Self {
        Weather { temp_c: 25.0, altitude_m: 0.0, humidity: 0.5 }
    }
}

#[derive(Clone, Copy, Debug)]
pub struct Air {
    /// Density, kg/m³.
    pub rho: f64,
    /// Kinematic viscosity, m²/s.
    pub nu: f64,
}

/// Specific gas constant of dry air, J/(kg·K) (ICAO standard atmosphere, Doc 7488).
const R_DRY: f64 = 287.058;
/// Specific gas constant of water vapour, J/(kg·K).
const R_VAPOUR: f64 = 461.495;

impl Air {
    pub fn from_weather(w: &Weather) -> Air {
        let t_k = w.temp_c + 273.15;
        // Pressure with altitude: ICAO standard atmosphere troposphere formula,
        // p = 101325 (1 - 2.25577e-5 h)^5.25588 Pa.
        let p = 101_325.0 * pow(1.0 - 2.255_77e-5 * w.altitude_m, 5.255_88);
        // Saturation vapour pressure over water: Buck (1981), J. Appl. Meteor. 20, 1527.
        let t = w.temp_c;
        let p_sat = 611.21 * exp((18.678 - t / 234.5) * (t / (257.14 + t)));
        let p_v = (w.humidity.clamp(0.0, 1.0)) * p_sat;
        let p_d = p - p_v;
        let rho = p_d / (R_DRY * t_k) + p_v / (R_VAPOUR * t_k);
        // Dynamic viscosity: Sutherland's law with the US Standard Atmosphere 1976 constants
        // (beta = 1.458e-6 kg/(m·s·K^0.5), S = 110.4 K).
        let mu = 1.458e-6 * pow(t_k, 1.5) / (t_k + 110.4);
        Air { rho, nu: mu / rho }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn sea_level_standard_density() {
        let a = Air::from_weather(&Weather { temp_c: 15.0, altitude_m: 0.0, humidity: 0.0 });
        assert!((a.rho - 1.225).abs() < 0.001, "rho {}", a.rho);
        assert!((a.nu - 1.46e-5).abs() < 0.02e-5, "nu {}", a.nu);
    }
    #[test]
    fn altitude_and_heat_thin_the_air() {
        let base = Air::from_weather(&Weather::default()).rho;
        let denver = Air::from_weather(&Weather { altitude_m: 1609.0, ..Weather::default() }).rho;
        let hot = Air::from_weather(&Weather { temp_c: 38.0, ..Weather::default() }).rho;
        assert!(denver < base * 0.86);
        assert!(hot < base);
    }
}
