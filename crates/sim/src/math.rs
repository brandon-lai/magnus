//! Vector maths and the only door to transcendental functions.
//!
//! Determinism rules for the whole crate (see README "Determinism"):
//! - every transcendental (sqrt, sin, cos, exp, ln, pow, atan2, tanh) goes through `libm`,
//!   the pure-Rust port of musl's libm. `f64::sin` and friends call the platform libm on
//!   native targets, which can differ from wasm in the last bit.
//! - no `mul_add`: a fused multiply-add rounds once where `a * b + c` rounds twice.
//!   Rust never contracts `a * b + c` into an FMA on its own, so plain arithmetic is safe.
//! - fixed iteration order everywhere: no HashMap iteration, no parallelism.

use core::ops::{Add, AddAssign, Div, Mul, Neg, Sub, SubAssign};
use serde::de::{self, SeqAccess, Visitor};
use serde::ser::SerializeTuple;
use serde::{Deserialize, Deserializer, Serialize, Serializer};

pub const PI: f64 = core::f64::consts::PI;
pub const TAU: f64 = 2.0 * PI;

#[inline]
pub fn sqrt(x: f64) -> f64 {
    libm::sqrt(x)
}
#[inline]
pub fn sin(x: f64) -> f64 {
    libm::sin(x)
}
#[inline]
pub fn cos(x: f64) -> f64 {
    libm::cos(x)
}
#[inline]
pub fn tan(x: f64) -> f64 {
    libm::tan(x)
}
#[inline]
pub fn atan(x: f64) -> f64 {
    libm::atan(x)
}
#[inline]
pub fn atan2(y: f64, x: f64) -> f64 {
    libm::atan2(y, x)
}
#[inline]
pub fn asin(x: f64) -> f64 {
    libm::asin(x)
}
#[inline]
pub fn acos(x: f64) -> f64 {
    libm::acos(x)
}
#[inline]
pub fn exp(x: f64) -> f64 {
    libm::exp(x)
}
#[inline]
pub fn ln(x: f64) -> f64 {
    libm::log(x)
}
#[inline]
pub fn pow(x: f64, y: f64) -> f64 {
    libm::pow(x, y)
}
#[inline]
pub fn tanh(x: f64) -> f64 {
    libm::tanh(x)
}
#[inline]
pub fn floor(x: f64) -> f64 {
    libm::floor(x)
}
#[inline]
pub fn ceil(x: f64) -> f64 {
    libm::ceil(x)
}
#[inline]
pub fn hypot2(a: f64, b: f64) -> f64 {
    sqrt(a * a + b * b)
}

#[inline]
pub fn deg(r: f64) -> f64 {
    r * (180.0 / PI)
}
#[inline]
pub fn rad(d: f64) -> f64 {
    d * (PI / 180.0)
}
#[inline]
pub fn clamp(x: f64, lo: f64, hi: f64) -> f64 {
    if x < lo {
        lo
    } else if x > hi {
        hi
    } else {
        x
    }
}
#[inline]
pub fn lerp(a: f64, b: f64, t: f64) -> f64 {
    a + (b - a) * t
}
/// Hermite smoothstep between edges a and b.
#[inline]
pub fn smoothstep(a: f64, b: f64, x: f64) -> f64 {
    let t = clamp((x - a) / (b - a), 0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}
#[inline]
pub fn sq(x: f64) -> f64 {
    x * x
}

/// Piecewise-linear interpolation through (x, y) knots sorted by x; clamps at the ends.
pub fn piecewise(knots: &[(f64, f64)], x: f64) -> f64 {
    if x <= knots[0].0 {
        return knots[0].1;
    }
    for i in 1..knots.len() {
        let (x1, y1) = knots[i];
        if x <= x1 {
            let (x0, y0) = knots[i - 1];
            return lerp(y0, y1, (x - x0) / (x1 - x0));
        }
    }
    knots[knots.len() - 1].1
}

#[derive(Clone, Copy, Debug, PartialEq, Default)]
pub struct V3 {
    pub x: f64,
    pub y: f64,
    pub z: f64,
}

impl V3 {
    pub const ZERO: V3 = V3 { x: 0.0, y: 0.0, z: 0.0 };
    pub const Y: V3 = V3 { x: 0.0, y: 1.0, z: 0.0 };

    #[inline]
    pub const fn new(x: f64, y: f64, z: f64) -> V3 {
        V3 { x, y, z }
    }
    #[inline]
    pub fn dot(self, o: V3) -> f64 {
        self.x * o.x + self.y * o.y + self.z * o.z
    }
    #[inline]
    pub fn cross(self, o: V3) -> V3 {
        V3::new(
            self.y * o.z - self.z * o.y,
            self.z * o.x - self.x * o.z,
            self.x * o.y - self.y * o.x,
        )
    }
    #[inline]
    pub fn len(self) -> f64 {
        sqrt(self.dot(self))
    }
    #[inline]
    pub fn len_sq(self) -> f64 {
        self.dot(self)
    }
    #[inline]
    pub fn norm(self) -> V3 {
        let l = self.len();
        if l > 0.0 {
            self * (1.0 / l)
        } else {
            V3::ZERO
        }
    }
    #[inline]
    pub fn horizontal(self) -> V3 {
        V3::new(self.x, 0.0, self.z)
    }
    /// Rotate about the world up axis by `a` radians (right-handed: +a turns +X toward -Z).
    #[inline]
    pub fn rot_y(self, a: f64) -> V3 {
        let (s, c) = (sin(a), cos(a));
        V3::new(c * self.x + s * self.z, self.y, -s * self.x + c * self.z)
    }
    /// Rodrigues rotation about a unit axis.
    pub fn rotate(self, axis: V3, a: f64) -> V3 {
        let (s, c) = (sin(a), cos(a));
        self * c + axis.cross(self) * s + axis * (axis.dot(self) * (1.0 - c))
    }
    pub fn is_finite(self) -> bool {
        self.x.is_finite() && self.y.is_finite() && self.z.is_finite()
    }
}

impl Add for V3 {
    type Output = V3;
    #[inline]
    fn add(self, o: V3) -> V3 {
        V3::new(self.x + o.x, self.y + o.y, self.z + o.z)
    }
}
impl Sub for V3 {
    type Output = V3;
    #[inline]
    fn sub(self, o: V3) -> V3 {
        V3::new(self.x - o.x, self.y - o.y, self.z - o.z)
    }
}
impl Mul<f64> for V3 {
    type Output = V3;
    #[inline]
    fn mul(self, k: f64) -> V3 {
        V3::new(self.x * k, self.y * k, self.z * k)
    }
}
impl Div<f64> for V3 {
    type Output = V3;
    #[inline]
    fn div(self, k: f64) -> V3 {
        V3::new(self.x / k, self.y / k, self.z / k)
    }
}
impl Neg for V3 {
    type Output = V3;
    #[inline]
    fn neg(self) -> V3 {
        V3::new(-self.x, -self.y, -self.z)
    }
}
impl AddAssign for V3 {
    #[inline]
    fn add_assign(&mut self, o: V3) {
        *self = *self + o;
    }
}
impl SubAssign for V3 {
    #[inline]
    fn sub_assign(&mut self, o: V3) {
        *self = *self - o;
    }
}

// JSON form is a compact [x, y, z] array.
impl Serialize for V3 {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        let mut t = s.serialize_tuple(3)?;
        t.serialize_element(&self.x)?;
        t.serialize_element(&self.y)?;
        t.serialize_element(&self.z)?;
        t.end()
    }
}
impl<'de> Deserialize<'de> for V3 {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<V3, D::Error> {
        struct Vis;
        impl<'de> Visitor<'de> for Vis {
            type Value = V3;
            fn expecting(&self, f: &mut core::fmt::Formatter) -> core::fmt::Result {
                f.write_str("[x, y, z]")
            }
            fn visit_seq<A: SeqAccess<'de>>(self, mut a: A) -> Result<V3, A::Error> {
                let x = a.next_element()?.ok_or_else(|| de::Error::invalid_length(0, &self))?;
                let y = a.next_element()?.ok_or_else(|| de::Error::invalid_length(1, &self))?;
                let z = a.next_element()?.ok_or_else(|| de::Error::invalid_length(2, &self))?;
                Ok(V3::new(x, y, z))
            }
        }
        d.deserialize_tuple(3, Vis)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn cross_is_right_handed() {
        let x = V3::new(1.0, 0.0, 0.0);
        let y = V3::new(0.0, 1.0, 0.0);
        assert_eq!(x.cross(y), V3::new(0.0, 0.0, 1.0));
    }
    #[test]
    fn piecewise_clamps_and_interpolates() {
        let k = [(0.0, 1.0), (10.0, 3.0)];
        assert_eq!(piecewise(&k, -5.0), 1.0);
        assert_eq!(piecewise(&k, 5.0), 2.0);
        assert_eq!(piecewise(&k, 50.0), 3.0);
    }
}
